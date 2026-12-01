import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Switch, Tooltip } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import RightOutlined from '@ant-design/icons/RightOutlined';
import { ColumnDict, ColumnStats, getColumnStats } from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';
import { Glyph, ROLES, roleOf } from './roles';

// Tab "Cột": danh sách trường như member list của Cube (ký hiệu kiểu, tên, vai trò tô màu), thêm cột khoá, tỉ lệ có
// dữ liệu và tình trạng khai báo cho chatbot. Bấm một dòng để mở ngăn sửa.
const TECH = /^(_id|externalId|createdAt|updatedAt|createdBy|updatedBy|__v)$/;

const Box = styled.div`
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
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
  .chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chips button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .chips button b {
    font-weight: 600;
    color: ${T.text3};
  }
  .chips button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
    border-color: #aecbfa;
  }
  .chips button[aria-pressed='true'] b {
    color: #174ea6;
  }
  .chips button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .head,
  .row {
    display: grid;
    grid-template-columns: minmax(220px, 2.2fr) 120px minmax(140px, 1.3fr) 120px 110px 20px;
    gap: 12px;
    align-items: center;
    padding: 0 14px;
  }
  .head {
    height: 34px;
    font-size: 11.5px;
    font-weight: 600;
    color: ${T.text3};
    background: #f8f9fa;
    border-bottom: 1px solid ${T.line};
  }
  .list {
    flex: 1;
    overflow-y: auto;
  }
  .row {
    appearance: none;
    width: 100%;
    min-height: 48px;
    border: 0;
    border-bottom: 1px solid ${T.lineSoft};
    background: none;
    font: inherit;
    text-align: left;
    color: ${T.text};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .row:hover {
    background: #f8f9fa;
  }
  .row:hover .go {
    color: ${T.text};
  }
  .row:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .name .t {
    min-width: 0;
  }
  .name .vi {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13.5px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name .vi.none {
    font-weight: 400;
    color: ${T.text3};
  }
  .name .vi .anticon {
    font-size: 11px;
    color: ${T.text3};
  }
  .name .code {
    display: block;
    font-family: ${T.mono};
    font-size: 11.5px;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .role {
    justify-self: start;
    font-size: 12px;
    font-weight: 600;
    border-radius: 999px;
    padding: 2px 10px;
    white-space: nowrap;
  }
  .keys {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 12px;
    color: ${T.text2};
  }
  .k {
    font-family: ${T.mono};
    font-size: 10.5px;
    font-weight: 700;
    color: #5f6368;
    background: #f1f3f4;
    border-radius: 4px;
    padding: 1px 5px;
  }
  .keys .ref {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: ${T.mono};
    font-size: 11.5px;
  }
  .fill {
    display: grid;
    gap: 4px;
    font-size: 11.5px;
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  .fill i {
    display: block;
    height: 4px;
    border-radius: 2px;
    background: #eef0f2;
    overflow: hidden;
  }
  .fill i b {
    display: block;
    height: 100%;
    background: #8ab4f8;
  }
  .ai {
    display: flex;
    gap: 4px;
  }
  .dot {
    font-size: 11px;
    font-weight: 600;
    border-radius: 4px;
    padding: 1px 6px;
    white-space: nowrap;
  }
  .dot.ok {
    color: #137333;
    background: #e6f4ea;
  }
  .dot.no {
    color: ${T.text3};
    background: #f1f3f4;
  }
  .go {
    font-size: 10px;
    color: ${T.text3};
  }
  .empty {
    padding: 32px;
    text-align: center;
    font-size: 13px;
    color: ${T.text2};
  }
  @media (max-width: 1000px) {
    .head {
      display: none;
    }
    .row {
      grid-template-columns: minmax(0, 1fr) auto 20px;
      padding: 8px 14px;
    }
    .row > :nth-child(3),
    .row > :nth-child(4),
    .row > :nth-child(5) {
      display: none;
    }
  }
`;

const fold = (t: string) =>
  (t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

interface Props {
  domain: string;
  table: string;
  columns: ColumnDict[];
  onOpen: (name: string) => void;
}

export default function ColumnsTab({ domain, table, columns, onOpen }: Props) {
  const [q, setQ] = useState('');
  const [role, setRole] = useState<string>('all');
  const [hide, setHide] = useState(true);
  const [stats, setStats] = useState<ColumnStats | null>(null);

  useEffect(() => {
    setStats(null);
    getColumnStats(domain, table).then(setStats).catch(() => setStats(null));
  }, [domain, table]);

  const quiet = (c: ColumnDict) => {
    const s = stats?.columns[c.column_name];
    return TECH.test(c.column_name) || (!!s && (s.filled === 0 || s.distinct <= 1));
  };

  const base = useMemo(() => {
    const needle = fold(q.trim());
    return columns.filter((c) =>
      needle ? fold(`${c.column_name} ${c.display_name || ''} ${(c.synonyms || []).join(' ')}`).includes(needle) : !hide || !quiet(c),
    );
  }, [columns, q, hide, stats]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const out: Record<string, number> = { all: base.length, none: 0 };
    base.forEach((c) => {
      const k = c.semantic_role || 'none';
      out[k] = (out[k] || 0) + 1;
    });
    return out;
  }, [base]);

  const shown = base.filter((c) => role === 'all' || (c.semantic_role || 'none') === role);
  const hiddenCount = columns.length - columns.filter((c) => !quiet(c)).length;

  const chips: [string, string][] = [
    ['all', 'Tất cả'],
    ...Object.entries(ROLES).map(([k, v]) => [k, v.label] as [string, string]),
    ['none', 'Chưa chọn vai trò'],
  ];

  return (
    <Box>
      <div className="bar">
        <Input
          allowClear
          size="small"
          prefix={<SearchOutlined style={{ color: T.text3 }} />}
          placeholder="Tìm cột theo tên hoặc cách gọi"
          aria-label="Tìm cột"
          style={{ width: 260 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="chips" role="group" aria-label="Lọc theo vai trò">
          {chips
            .filter(([k]) => k === 'all' || counts[k])
            .map(([k, label]) => (
              <button key={k} type="button" aria-pressed={role === k} onClick={() => setRole(k)}>
                {label}
                <b>{counts[k] || 0}</b>
              </button>
            ))}
        </div>
        <span className="sp" />
        <Tooltip title="Cột trống, chỉ có một giá trị (theo dữ liệu thật) hoặc cột kỹ thuật như _id, createdAt. Gõ tìm vẫn hiện.">
          <label>
            <Switch size="small" checked={hide} onChange={setHide} aria-label="Ẩn cột trống và cột kỹ thuật" />
            Ẩn cột trống / kỹ thuật{hide && hiddenCount ? ` (${hiddenCount})` : ''}
          </label>
        </Tooltip>
      </div>
      <div className="head" aria-hidden>
        <span>Cột</span>
        <span>Vai trò</span>
        <span>Khoá</span>
        <span>Có dữ liệu</span>
        <span>Cho chatbot</span>
        <span />
      </div>
      <div className="list" role="list">
        {!shown.length && <div className="empty">{q ? `Không có cột nào khớp “${q}”.` : 'Không có cột nào.'}</div>}
        {shown.map((c) => {
          const r = roleOf(c.semantic_role);
          const s = stats?.columns[c.column_name];
          const pct = stats?.total && s ? Math.round((100 * s.filled) / stats.total) : null;
          const described = !!c.description;
          const called = (c.synonyms || []).length + Object.keys(c.value_aliases || {}).length;
          return (
            <button type="button" role="listitem" className="row" key={c.column_name} onClick={() => onOpen(c.column_name)}>
              <span className="name">
                <Glyph dataType={c.data_type} role={c.semantic_role} />
                <span className="t">
                  <span className={`vi${c.display_name ? '' : ' none'}`}>
                    {c.display_name || 'Chưa đặt tên'}
                    {c.is_pii && <LockOutlined aria-label="Thông tin cá nhân" />}
                  </span>
                  <span className="code">{c.column_name}</span>
                </span>
              </span>
              <span className="role" style={{ color: r.fg, background: r.bg }}>
                {r.label}
              </span>
              <span className="keys">
                {c.is_pk && <span className="k">PK</span>}
                {c.is_unique && !c.is_pk && <span className="k">UQ</span>}
                {c.is_fk && <span className="k">FK</span>}
                {c.referenced_table && (
                  <span className="ref" title={`${c.referenced_table}.${c.referenced_column || ''}`}>
                    → {c.referenced_table}
                    {c.referenced_column ? `.${c.referenced_column}` : ''}
                  </span>
                )}
              </span>
              <span className="fill">
                {pct === null ? '—' : `${pct}%`}
                {pct !== null && (
                  <i aria-hidden>
                    <b style={{ width: `${pct}%` }} />
                  </i>
                )}
              </span>
              <span className="ai">
                <span className={`dot ${described ? 'ok' : 'no'}`} title={described ? 'Đã có mô tả' : 'Chưa có mô tả'}>
                  {described ? 'Mô tả' : 'Thiếu mô tả'}
                </span>
                {called > 0 && (
                  <span className="dot ok" title="Số cách gọi đã khai (cột + từng giá trị)">
                    {called} cách gọi
                  </span>
                )}
              </span>
              <RightOutlined className="go" />
            </button>
          );
        })}
      </div>
    </Box>
  );
}
