import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Spin } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import CaretRightOutlined from '@ant-design/icons/CaretRightOutlined';
import FolderOutlined from '@ant-design/icons/FolderOutlined';
import FolderOpenOutlined from '@ant-design/icons/FolderOpenOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import { TableListItem } from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';

// Cây bảng bên trái như cây file của Data Model trong Cube: tab "Bảng | Thay đổi", thư mục theo chủ đề, bảng chưa khai
// để riêng (gõ tìm để thu hẹp).
const MAX_UNSAVED = 150;

const Box = styled.nav`
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: ${T.panel};
  border-right: 1px solid ${T.line};
  @media (max-width: 1000px) {
    height: 360px;
    border-right: 0;
    border-bottom: 1px solid ${T.line};
  }
  .tabs {
    display: flex;
    gap: 20px;
    padding: 0 14px;
    border-bottom: 1px solid ${T.line};
  }
  .tabs button {
    appearance: none;
    position: relative;
    border: 0;
    background: none;
    padding: 12px 0 10px;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .tabs button[aria-selected='true'] {
    color: ${T.text};
    font-weight: 600;
  }
  .tabs button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: ${T.brand};
    border-radius: 2px 2px 0 0;
  }
  .tabs b {
    margin-left: 6px;
    font-size: 11px;
    color: #fff;
    background: ${T.brand};
    border-radius: 9px;
    padding: 0 6px;
  }
  .search {
    padding: 10px 12px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 6px 12px;
  }
  .folder,
  .file {
    appearance: none;
    display: grid;
    align-items: center;
    gap: 6px;
    width: 100%;
    border: 0;
    background: none;
    border-radius: 6px;
    font: inherit;
    text-align: left;
    cursor: pointer;
    color: ${T.text};
  }
  .folder {
    grid-template-columns: 10px 16px minmax(0, 1fr) auto;
    padding: 6px 8px;
    font-size: 13px;
    font-weight: 500;
  }
  .folder .car {
    font-size: 9px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  .folder[aria-expanded='true'] .car {
    transform: rotate(90deg);
  }
  .folder .ic {
    color: ${T.text3};
  }
  .folder .n {
    font-size: 11.5px;
    color: ${T.text3};
    font-variant-numeric: tabular-nums;
  }
  .file {
    grid-template-columns: 16px minmax(0, 1fr) auto;
    padding: 5px 8px 5px 34px;
    font-size: 13px;
  }
  .folder:hover,
  .file:hover {
    background: ${T.hover};
  }
  .file[aria-current='true'] {
    background: #fce8e6;
  }
  .file[aria-current='true'] .lb {
    font-weight: 600;
  }
  .file[aria-current='true'] .ic {
    color: ${T.brand};
  }
  .folder:focus-visible,
  .file:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .file .ic {
    color: ${T.text3};
    font-size: 13px;
  }
  .file .lb {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .file .lb small {
    display: block;
    font-family: ${T.mono};
    font-size: 11px;
    color: ${T.text3};
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .file .rows {
    font-size: 11.5px;
    color: ${T.text3};
    font-variant-numeric: tabular-nums;
  }
  .file .dirty {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #f29900;
  }
  .more,
  .empty {
    padding: 8px 12px;
    font-size: 12px;
    color: ${T.text3};
  }
  .changes {
    padding: 12px 14px;
    display: grid;
    gap: 8px;
    font-size: 13px;
  }
  .changes .c {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .changes .c .dirty {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #f29900;
  }
`;

const compact = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')}tr` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

interface Props {
  domain: string;
  tables: TableListItem[];
  loading: boolean;
  selected: string | null;
  dirtyParts: string[];
  onSelect: (name: string) => void;
}

export default function TableTree({ domain, tables, loading, selected, dirtyParts, onSelect }: Props) {
  const [tab, setTab] = useState<'tables' | 'changes'>('tables');
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({ unsaved: true });
  const [subjects, setSubjects] = useState<{ label: string; base_tables: string[] }[]>([]);

  useEffect(() => {
    fetch(`/api/v1/subject-areas?domain=${domain}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => setSubjects(Array.isArray(list) ? list : []))
      .catch(() => setSubjects([]));
  }, [domain]);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (t: TableListItem) => !needle || `${t.dataset_name} ${t.display_name || ''} ${t.excel_desc}`.toLowerCase().includes(needle);
    const saved = tables.filter((t) => t.saved && match(t));
    const placed = new Set<string>();
    const out: { key: string; title: string; items: TableListItem[]; total?: number }[] = [];
    subjects.forEach((s) => {
      const items = saved.filter((t) => s.base_tables.includes(t.dataset_name));
      items.forEach((t) => placed.add(t.dataset_name));
      if (items.length) out.push({ key: `s:${s.label}`, title: s.label, items });
    });
    const rest = saved.filter((t) => !placed.has(t.dataset_name));
    if (rest.length) out.push({ key: 'rest', title: 'Bảng khác', items: rest });
    const unsaved = tables.filter((t) => !t.saved && match(t));
    if (unsaved.length) out.push({ key: 'unsaved', title: 'Chưa khai', items: unsaved.slice(0, MAX_UNSAVED), total: unsaved.length });
    return out;
  }, [tables, subjects, q]);

  return (
    <Box aria-label="Danh sách bảng">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'tables'} onClick={() => setTab('tables')}>
          Bảng
        </button>
        <button type="button" role="tab" aria-selected={tab === 'changes'} onClick={() => setTab('changes')}>
          Thay đổi{dirtyParts.length > 0 && <b>{dirtyParts.length}</b>}
        </button>
      </div>
      {tab === 'changes' ? (
        <div className="changes">
          {dirtyParts.length ? (
            <>
              <div style={{ color: T.text2 }}>
                Bảng <b style={{ color: T.text }}>{selected}</b> có thay đổi chưa lưu:
              </div>
              {dirtyParts.map((p) => (
                <div className="c" key={p}>
                  <span className="dirty" />
                  {p}
                </div>
              ))}
            </>
          ) : (
            <div style={{ color: T.text3 }}>Không có thay đổi chưa lưu.</div>
          )}
        </div>
      ) : (
        <>
          <div className="search">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: T.text3 }} />}
              placeholder="Tìm bảng"
              aria-label="Tìm bảng"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="list">
            {loading && !tables.length ? (
              <div className="empty">
                <Spin size="small" />
              </div>
            ) : !groups.length ? (
              <div className="empty">Không có bảng nào khớp “{q}”.</div>
            ) : (
              groups.map((g) => {
                const open = q ? true : !closed[g.key];
                return (
                  <div key={g.key}>
                    <button
                      type="button"
                      className="folder"
                      aria-expanded={open}
                      onClick={() => setClosed((c) => ({ ...c, [g.key]: open }))}
                    >
                      <CaretRightOutlined className="car" />
                      {open ? <FolderOpenOutlined className="ic" /> : <FolderOutlined className="ic" />}
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.title}</span>
                      <span className="n">{g.total ?? g.items.length}</span>
                    </button>
                    {open &&
                      g.items.map((t) => (
                        <button
                          type="button"
                          key={t.dataset_name}
                          className="file"
                          aria-current={t.dataset_name === selected}
                          onClick={() => onSelect(t.dataset_name)}
                          title={`${t.display_name || t.excel_desc || t.dataset_name} · ${t.dataset_name}`}
                        >
                          <TableOutlined className="ic" />
                          <span className="lb">
                            {t.display_name || t.excel_desc || t.dataset_name}
                            <small>{t.dataset_name}</small>
                          </span>
                          {t.dataset_name === selected && dirtyParts.length ? (
                            <span className="dirty" aria-label="Có thay đổi chưa lưu" />
                          ) : (
                            <span className="rows">{compact(t.row_count)}</span>
                          )}
                        </button>
                      ))}
                    {open && g.total && g.total > g.items.length && (
                      <div className="more">Còn {g.total - g.items.length} bảng — gõ tên để tìm.</div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </Box>
  );
}
