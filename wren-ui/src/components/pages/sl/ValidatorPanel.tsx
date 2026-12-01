import { useMemo, useState } from 'react';
import styled from 'styled-components';
import { Spin } from 'antd';
import CloseCircleFilled from '@ant-design/icons/CloseCircleFilled';
import WarningFilled from '@ant-design/icons/WarningFilled';
import InfoCircleFilled from '@ant-design/icons/InfoCircleFilled';
import CheckCircleFilled from '@ant-design/icons/CheckCircleFilled';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import ArrowRightOutlined from '@ant-design/icons/ArrowRightOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import { T } from '@/components/pages/explore/theme';
import { Btn } from './kit';

// Kiểm tra toàn mô hình — như LookML Validator của Looker: mọi vấn đề của mô hình trong một danh sách, chia mức Lỗi /
// Cảnh báo / Gợi ý, nhóm theo bảng, mỗi dòng có nút "Đi tới" mở đúng bảng / tab / mục cần sửa. API /validate (chỉ đọc).
export type Level = 'error' | 'warning' | 'info';
export interface Issue {
  level: Level;
  code: string;
  message: string;
  hint?: string | null;
  target: { table: string | null; tab: string | null; item: string | null };
}
export interface Validation {
  issues: Issue[];
  summary: Record<Level, number>;
  tables: number;
}

const LEVELS: Record<Level, { label: string; fg: string; bg: string; icon: React.ReactNode }> = {
  error: { label: 'Lỗi', fg: '#c5221f', bg: '#fce8e6', icon: <CloseCircleFilled /> },
  warning: { label: 'Cảnh báo', fg: '#b06000', bg: '#fef7e0', icon: <WarningFilled /> },
  info: { label: 'Gợi ý', fg: '#1967d2', bg: '#e8f0fe', icon: <InfoCircleFilled /> },
};

const Box = styled.div`
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: ${T.panel};
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 16px 20px 12px;
    border-bottom: 1px solid ${T.line};
  }
  .head h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .head .sub {
    font-size: 13px;
    color: ${T.text2};
  }
  .head .sp {
    flex: 1;
  }
  .sum {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    padding: 12px 20px;
    border-bottom: 1px solid ${T.line};
  }
  .sum button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 14px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .sum button b {
    font-weight: 700;
    color: ${T.text};
    font-variant-numeric: tabular-nums;
  }
  .sum button[aria-pressed='true'] {
    border-color: #aecbfa;
    background: #e8f0fe;
    color: #174ea6;
  }
  .sum button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 20px 24px;
  }
  .group {
    margin-top: 14px;
  }
  .gh {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 0;
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
  }
  .gh code {
    font-family: ${T.mono};
    font-size: 12px;
    font-weight: 400;
    color: ${T.text2};
  }
  .gh .c {
    margin-left: auto;
    display: flex;
    gap: 6px;
  }
  .gh .c span {
    font-size: 11.5px;
    font-weight: 700;
    border-radius: 999px;
    padding: 0 8px;
    line-height: 20px;
  }
  .row {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) auto;
    gap: 10px;
    align-items: start;
    padding: 10px 12px;
    border: 1px solid ${T.line};
    border-radius: 8px;
    background: #fff;
  }
  .row + .row {
    margin-top: 6px;
  }
  .row .ic {
    font-size: 15px;
    padding-top: 1px;
  }
  .row .m {
    font-size: 13.5px;
    line-height: 1.5;
    color: ${T.text};
  }
  .row .h {
    margin-top: 2px;
    font-size: 12.5px;
    color: ${T.text2};
  }
  .row .k {
    margin-top: 4px;
    font-family: ${T.mono};
    font-size: 11px;
    color: ${T.text3};
  }
  .ok {
    display: grid;
    place-items: center;
    padding: 60px 20px;
    text-align: center;
    color: ${T.text2};
    font-size: 14px;
  }
  .ok .anticon {
    font-size: 36px;
    color: #137333;
    margin-bottom: 10px;
  }
`;

interface Props {
  data: Validation | null;
  loading: boolean;
  tableLabel: (t: string) => string;
  onRefresh: () => void;
  onGo: (target: Issue['target']) => void;
  onClose: () => void;
}

export default function ValidatorPanel({ data, loading, tableLabel, onRefresh, onGo, onClose }: Props) {
  const [level, setLevel] = useState<'all' | Level>('all');
  const groups = useMemo(() => {
    const out: Record<string, Issue[]> = {};
    (data?.issues || [])
      .filter((i) => level === 'all' || i.level === level)
      .forEach((i) => (out[i.target.table || '—'] = [...(out[i.target.table || '—'] || []), i]));
    return Object.entries(out).sort(
      ([, a], [, b]) => b.filter((i) => i.level === 'error').length - a.filter((i) => i.level === 'error').length || b.length - a.length,
    );
  }, [data, level]);
  const total = data?.issues.length || 0;

  return (
    <Box aria-label="Kiểm tra mô hình">
      <div className="head">
        <div>
          <h1>Kiểm tra mô hình</h1>
          <div className="sub">
            Rà {data?.tables ?? '…'} bảng đã khai: tham chiếu bị gãy, cách gọi trùng nhau, phần còn thiếu. Chỉ đọc định nghĩa, không chạy
            truy vấn.
          </div>
        </div>
        <span className="sp" />
        <Btn type="button" onClick={onRefresh} disabled={loading}>
          <ReloadOutlined spin={loading} /> Kiểm tra lại
        </Btn>
        <Btn type="button" className="sq" aria-label="Đóng" title="Đóng" onClick={onClose}>
          <CloseOutlined />
        </Btn>
      </div>
      <div className="sum" role="group" aria-label="Lọc theo mức">
        <button type="button" aria-pressed={level === 'all'} onClick={() => setLevel('all')}>
          Tất cả <b>{total}</b>
        </button>
        {(Object.keys(LEVELS) as Level[]).map((k) => (
          <button key={k} type="button" aria-pressed={level === k} onClick={() => setLevel(k)}>
            <span style={{ color: LEVELS[k].fg }}>{LEVELS[k].icon}</span>
            {LEVELS[k].label} <b>{data?.summary[k] ?? 0}</b>
          </button>
        ))}
      </div>
      <div className="list">
        {loading && !data ? (
          <div className="ok">
            <Spin />
          </div>
        ) : !groups.length ? (
          <div className="ok">
            <div>
              <CheckCircleFilled />
              <div style={{ fontSize: 16, fontWeight: 600, color: T.text }}>Không có vấn đề nào{level !== 'all' ? ` ở mức ${LEVELS[level].label.toLowerCase()}` : ''}</div>
              Mô hình đang nhất quán.
            </div>
          </div>
        ) : (
          groups.map(([table, list]) => (
            <section className="group" key={table} aria-label={table}>
              <div className="gh">
                {table === '—' ? 'Chung' : tableLabel(table)}
                {table !== '—' && <code>{table}</code>}
                <span className="c">
                  {(Object.keys(LEVELS) as Level[]).map((k) => {
                    const n = list.filter((i) => i.level === k).length;
                    return n ? (
                      <span key={k} style={{ color: LEVELS[k].fg, background: LEVELS[k].bg }}>
                        {n} {LEVELS[k].label.toLowerCase()}
                      </span>
                    ) : null;
                  })}
                </span>
              </div>
              {list.map((i, n) => (
                <div className="row" key={n}>
                  <span className="ic" style={{ color: LEVELS[i.level].fg }} aria-label={LEVELS[i.level].label}>
                    {LEVELS[i.level].icon}
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <div className="m">{i.message}</div>
                    {i.hint && <div className="h">{i.hint}</div>}
                    <div className="k">{i.code}</div>
                  </span>
                  {i.target.table && (
                    <Btn type="button" className="go" onClick={() => onGo(i.target)}>
                      Đi tới <ArrowRightOutlined />
                    </Btn>
                  )}
                </div>
              ))}
            </section>
          ))
        )}
      </div>
    </Box>
  );
}
