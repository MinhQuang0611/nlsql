import { useEffect, useMemo, useState } from 'react';
import EditOutlined from '@ant-design/icons/EditOutlined';
import ScissorOutlined from '@ant-design/icons/ScissorOutlined';
import styled from 'styled-components';
import { Checkbox, Input, Radio, Tooltip, message } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import RightOutlined from '@ant-design/icons/RightOutlined';
import { Btn, Callout, Chip, K, api } from './ui';
import { GOOD, LEVEL, Weight, WeightMeter, levelOf, weightAdvice } from './SubjectWeight';
import ViewDiagram, { DiagramRow } from './ViewDiagram';

// Bấm một bảng trên sơ đồ → cuộn tới nhóm của bảng đó.
const scrollTo = (id: string) =>
  requestAnimationFrame(() =>
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  );

// Thành phần chủ đề đưa ra cho AI — như `includes` của view Cube / các field của explore Looker. Luồng hỏi đáp kiểu view
// (agents/view_planner.py) chỉ cho AI chọn trong danh sách này: chiều (Bảng.cột) để lọc / chia nhóm, chỉ tiêu, quy tắc.
// Chưa khai (members = null) thì tự gợi ý: cột đã mô tả của mọi bảng trong chủ đề, chỉ tiêu của bảng chính, quy tắc mà
// mọi bảng của nó nằm trong chủ đề — đúng cách semantic/views.py tính.
export interface Members {
  dimensions: string[];
  measures: string[];
  segments: string[];
  labels?: Record<string, string>; // "Bảng.cột" → tên hiển thị admin đặt (AI thấy tên này)
  aliases?: Record<string, string>; // chỉ đọc: "Bảng.cột" → tên thành phần AI thấy (máy chủ sinh)
}

export interface MemberColumn {
  name: string;
  label: string;
  role?: string | null;
  described: boolean;
  pii?: boolean;
}

export interface MemberTable {
  name: string;
  label: string;
  columns?: MemberColumn[];
  metrics: { name: string; label: string }[];
}

export interface Segment {
  name: string;
  label: string;
  tables: string[];
}

// Thông tin từng trường (API /members/signals): % dòng có dữ liệu, mô tả / cách gọi, cá nhân, lý do thừa; kèm đề xuất bỏ.
export interface FieldInfo {
  fill: number | null;
  described: boolean;
  aliases: number;
  pii: boolean;
  entity: boolean;
  reason: string | null;
  kind: string | null;
}

export interface Signals {
  fields: Record<string, FieldInfo>;
  suggest: { member: string; kind: string; reason: string; sure: boolean }[];
  totals: Record<string, number>;
  fill_low: number;
}

const Sig = styled.span`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-top: 2px;
  font-size: 11px;
  color: ${K.faint};
  .fillbar {
    display: inline-block;
    width: 28px;
    height: 4px;
    border-radius: 2px;
    background: #eef0f3;
    overflow: hidden;
    vertical-align: middle;
  }
  .fillbar i {
    display: block;
    height: 100%;
    background: #98a2b3;
  }
  .fillbar.low i {
    background: ${K.warn};
  }
  .tag {
    padding: 0 6px;
    border-radius: 999px;
    line-height: 16px;
    background: #f2f4f7;
    color: ${K.ink2};
  }
  .tag.pii {
    background: ${K.orangeSoft};
    color: ${K.orange};
  }
  .tag.drop {
    background: ${K.warnSoft};
    color: ${K.warn};
  }
  .tag.ok {
    background: ${K.okSoft};
    color: ${K.ok};
  }
`;

/** Một dòng tín hiệu dưới tên trường: thanh % có dữ liệu, số cách gọi, cá nhân, lý do thừa / chưa mô tả. */
function FieldSignal({
  info,
  described,
}: {
  info?: FieldInfo;
  described: boolean;
}) {
  if (!info)
    return described ? null : <span className="hint">chưa mô tả</span>;
  const pct = info.fill === null ? null : Math.round(info.fill * 1000) / 10;
  return (
    <Sig>
      {pct !== null && (
        <span title={`${pct}% dòng có dữ liệu`}>
          <span className={`fillbar${pct < 5 ? ' low' : ''}`}>
            <i style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
          </span>{' '}
          {pct}%
        </span>
      )}
      {info.entity && <span className="tag ok">mã / tên</span>}
      {info.aliases > 0 && (
        <span className="tag">{info.aliases} cách gọi</span>
      )}
      {info.pii && <span className="tag pii">cá nhân</span>}
      {info.reason && <span className="tag drop">{info.reason}</span>}
      {!info.reason && !described && (
        <span className="tag drop">chưa mô tả</span>
      )}
    </Sig>
  );
}

const Review = styled.div`
  margin-top: 12px;
  border: 1px solid ${K.line};
  border-radius: 10px;
  background: #fff;
  overflow: hidden;
  > header {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px 10px;
  }
  > header > div {
    flex: 1;
    min-width: 0;
  }
  h4 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: ${K.ink};
  }
  > header p {
    margin: 2px 0 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: ${K.muted};
  }
  section {
    padding: 0 16px 10px;
  }
  .gt {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 8px 0 4px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: ${K.muted};
  }
  .gt .n {
    font-weight: 500;
    letter-spacing: 0;
    font-variant-numeric: tabular-nums;
  }
  .lnk {
    appearance: none;
    margin-left: auto;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
    color: ${K.blue};
    cursor: pointer;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 16px;
  }
  @media (max-width: 900px) {
    ul {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    border-bottom: 1px solid ${K.line};
  }
  li .ant-checkbox-wrapper {
    min-width: 0;
    font-size: 13px;
  }
  li .f {
    color: ${K.ink};
  }
  li .t {
    margin-left: 6px;
    font-size: 11.5px;
    color: ${K.faint};
  }
  .why {
    font-size: 11.5px;
    color: ${K.muted};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 200px;
  }
  .why.k-pii {
    color: ${K.orange};
  }
  .none {
    padding: 4px 16px 14px;
    font-size: 13px;
    color: ${K.muted};
  }
  > footer {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    border-top: 1px solid ${K.line};
    background: ${K.alt};
    font-size: 12.5px;
    color: ${K.muted};
  }
  > footer span {
    flex: 1;
  }
`;

interface SubjectLike {
  base_tables: string[];
  tables: string[];
  members?: Members | null;
  members_effective?: Members | null;
}

export function suggestMembers(
  s: SubjectLike,
  byName: Record<string, MemberTable>,
  segments: Segment[],
): Members {
  const all = [...s.base_tables, ...s.tables];
  const inside = new Set(all);
  return {
    dimensions: all.flatMap((t) =>
      (byName[t]?.columns || [])
        .filter((c) => c.described)
        .map((c) => `${t}.${c.name}`),
    ),
    measures: s.base_tables.flatMap((t) =>
      (byName[t]?.metrics || []).map((m) => m.name),
    ),
    segments: segments
      .filter((r) => r.tables.every((t) => inside.has(t)))
      .map((r) => r.name),
  };
}

/** Bỏ thành phần không còn thuộc chủ đề (đã đổi bảng) — gửi lên mới không bị từ chối. */
export function pruneMembers(
  m: Members,
  s: SubjectLike,
  byName: Record<string, MemberTable>,
  segments: Segment[],
): Members {
  const inside = new Set([...s.base_tables, ...s.tables]);
  const metrics = new Set(
    Array.from(inside).flatMap((t) =>
      (byName[t]?.metrics || []).map((x) => x.name),
    ),
  );
  const dimensions = m.dimensions.filter((d) => inside.has(d.split('.')[0]));
  return {
    labels: Object.fromEntries(
      Object.entries(m.labels || {}).filter(
        ([k, v]) => dimensions.includes(k) && v.trim(),
      ),
    ),
    dimensions,
    measures: m.measures.filter((x) => metrics.has(x)),
    segments: m.segments.filter((x) =>
      segments.some(
        (r) => r.name === x && r.tables.every((t) => inside.has(t)),
      ),
    ),
  };
}

const Wrap = styled.div`
  .meter {
    max-width: 520px;
    margin-top: 14px;
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .grp + .grp {
    margin-top: 10px;
  }
  .gh {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 6px;
    font-size: 13px;
    font-weight: 600;
    color: ${K.ink};
  }
  .gh .code {
    font-family: ${K.mono};
    font-size: 11.5px;
    font-weight: 400;
    color: ${K.faint};
  }
  .gh .n {
    font-weight: 500;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
  .gh .sp {
    flex: 1;
  }
  .more {
    appearance: none;
    border: 0;
    background: none;
    padding: 0 4px;
    font: inherit;
    font-size: 12.5px;
    color: ${K.blue};
    cursor: pointer;
  }
  .more:focus-visible {
    outline: 2px solid ${K.blue};
    border-radius: 4px;
  }
  .none {
    color: ${K.faint};
    font-size: 13.5px;
  }
`;

const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 2px 14px;
  .ant-checkbox-wrapper {
    margin: 0;
    padding: 3px 0;
    font-size: 13.5px;
    align-items: flex-start;
  }
  .lbl {
    display: inline-flex;
    flex-direction: column;
    line-height: 1.3;
  }
  .lbl .code {
    font-family: ${K.mono};
    font-size: 11px;
    color: ${K.faint};
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 6px;
  }
  .row .ant-input {
    grid-column: 1 / -1;
    margin: 0 0 4px 24px;
    width: calc(100% - 24px);
  }
  .ren {
    appearance: none;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${K.faint};
    cursor: pointer;
    opacity: 0;
    transition:
      opacity 0.12s,
      color 0.12s;
  }
  .row:hover .ren,
  .ren:focus-visible {
    opacity: 1;
  }
  .ren:hover {
    color: ${K.ink};
    background: #f2f4f7;
  }
  .lbl .hint {
    font-size: 11.5px;
    font-style: italic;
    color: ${K.faint};
  }
`;

const Box = styled.div`
  border: 1px solid ${K.line};
  border-radius: 10px;
  padding: 12px 14px;
  & + & {
    margin-top: 12px;
  }
  > .t {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: ${K.ink};
  }
  > .t .fold {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    border: 0;
    background: none;
    padding: 2px 0;
    font: inherit;
    color: inherit;
    cursor: pointer;
    text-align: left;
  }
  > .t .fold .anticon {
    font-size: 10px;
    color: ${K.faint};
    transition: transform 0.15s;
  }
  > .t .fold[aria-expanded='true'] .anticon {
    transform: rotate(90deg);
  }
  > .t .fold:focus-visible {
    outline: 2px solid ${K.blue};
    border-radius: 4px;
  }
  > .t + * {
    margin-top: 8px;
  }
  > .t .code {
    font-family: ${K.mono};
    font-size: 11.5px;
    font-weight: 400;
    color: ${K.faint};
  }
  > .t .n {
    margin-left: auto;
    font-weight: 500;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
`;

// ── Chế độ xem: danh sách thành phần như panel trường của Looker / danh sách member của view Cube ──
// Mỗi dòng một trường: biểu tượng theo loại (Aa chiều · # chỉ tiêu · ⏱ thời gian · ƒ quy tắc, cùng màu với trang Khám
// phá), tên hiển thị, và "AI thấy" — tên thành phần thật sự đưa cho AI. Nhóm theo bảng, gập / mở được; nhóm dài chỉ hiện
// vài dòng đầu.
const ROWS = 10;

const Browse = styled.div`
  .bar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .bar .ant-input-affix-wrapper {
    width: 280px;
    max-width: 100%;
  }
  .bar .mode {
    font-size: 12.5px;
    color: ${K.muted};
  }
  .bar .sp {
    flex: 1;
  }
  .weight {
    max-width: 520px;
    margin-bottom: 14px;
  }
  .weight p {
    margin: 2px 0 0;
    font-size: 12.5px;
    line-height: 1.5;
  }
  .list {
    border: 1px solid ${K.line};
    border-radius: 10px;
    overflow: hidden;
    background: #fff;
  }
  .grp + .grp {
    border-top: 1px solid ${K.line};
  }
  .gh {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 10px 14px;
    border: 0;
    background: ${K.alt};
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    color: ${K.ink};
    text-align: left;
    cursor: pointer;
  }
  .gh:hover {
    background: #f2f4f7;
  }
  .gh:focus-visible {
    outline: 2px solid ${K.blue};
    outline-offset: -2px;
  }
  .gh .car {
    font-size: 10px;
    color: ${K.faint};
    transition: transform 0.15s cubic-bezier(0.23, 1, 0.32, 1);
  }
  .gh[aria-expanded='true'] .car {
    transform: rotate(90deg);
  }
  .gh .code {
    font-family: ${K.mono};
    font-size: 11.5px;
    font-weight: 400;
    color: ${K.faint};
  }
  .gh .n {
    margin-left: auto;
    font-size: 12px;
    font-weight: 500;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
  .rows {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 4px 6px 8px;
  }
  @media (max-width: 900px) {
    .rows {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .row {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr);
    align-items: baseline;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    min-width: 0;
  }
  .row:hover {
    background: ${K.alt};
  }
  .g {
    font-family: ${K.mono};
    font-size: 11px;
    font-weight: 700;
    text-align: center;
  }
  .lb {
    min-width: 0;
    font-size: 13.5px;
    color: ${K.ink};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lb .own {
    margin-left: 6px;
    font-size: 11px;
    font-weight: 500;
    color: ${K.ok};
  }
  .ai {
    grid-column: 2;
    font-size: 11px;
    color: ${K.faint};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ai b {
    font-weight: 500;
    color: ${K.muted};
  }
  .ai code {
    margin-left: 4px;
    font-family: ${K.mono};
    font-size: 11px;
    color: ${K.faint};
    background: none;
    padding: 0;
  }
  .more {
    appearance: none;
    grid-column: 1 / -1;
    justify-self: start;
    margin: 2px 8px 4px;
    padding: 2px 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 12.5px;
    color: ${K.blue};
    cursor: pointer;
  }
  .empty {
    padding: 28px 16px;
    text-align: center;
    font-size: 13.5px;
    color: ${K.muted};
  }
`;

type BrowseKind = 'dimension' | 'measure' | 'time' | 'segment';
const GLYPH: Record<BrowseKind, { g: string; color: string }> = {
  dimension: { g: 'Aa', color: '#1967d2' },
  measure: { g: '#', color: '#b3460d' },
  time: { g: '⏱', color: '#137333' },
  segment: { g: 'ƒ', color: '#5f6368' },
};

interface BrowseItem {
  key: string;
  label: string;
  ai: string;
  kind: BrowseKind;
  own?: boolean;
  title?: string;
}

interface BrowseProps {
  s: SubjectLike;
  byName: Record<string, MemberTable>;
  segments: Segment[];
  weight?: Weight | null;
  onEdit?: () => void;
  diagram?: DiagramRow[];
}

export function MembersBrowse({
  s,
  byName,
  segments,
  weight,
  onEdit,
  diagram,
}: BrowseProps) {
  const m =
    s.members_effective || s.members || suggestMembers(s, byName, segments);
  const declared = !!s.members;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState<Record<string, boolean>>({});
  const needle = q.trim().toLowerCase();
  const allTables = [...s.base_tables, ...s.tables];

  const groups = useMemo(() => {
    const metricOf = (n: string) =>
      allTables
        .flatMap((t) => byName[t]?.metrics || [])
        .find((x) => x.name === n);
    const out: {
      id: string;
      title: string;
      code?: string;
      items: BrowseItem[];
      defaultOpen: boolean;
    }[] = [];
    out.push({
      id: '__m',
      title: 'Chỉ tiêu',
      items: m.measures.map((n) => ({
        key: n,
        label: metricOf(n)?.label || n,
        ai: n,
        kind: 'measure' as const,
      })),
      defaultOpen: true,
    });
    allTables.forEach((t, i) => {
      const cols = m.dimensions.filter((d) => d.split('.')[0] === t);
      if (!cols.length) return;
      out.push({
        id: t,
        title: byName[t]?.label || t,
        code: t,
        defaultOpen: i === 0,
        items: cols.map((d) => {
          const c = byName[t]?.columns?.find((x) => x.name === d.split('.')[1]);
          return {
            key: d,
            label: m.labels?.[d] || c?.label || d.split('.')[1],
            ai: m.aliases?.[d] || d,
            kind:
              c?.role === 'time' ? ('time' as const) : ('dimension' as const),
            own: !!m.labels?.[d],
            title: `Cột ${d}${c?.label && m.labels?.[d] ? ` · tên gốc: ${c.label}` : ''}`,
          };
        }),
      });
    });
    if (m.segments.length)
      out.push({
        id: '__s',
        title: 'Quy tắc',
        defaultOpen: true,
        items: m.segments.map((n) => ({
          key: n,
          label: segments.find((r) => r.name === n)?.label || n,
          ai: n,
          kind: 'segment' as const,
        })),
      });
    return out;
  }, [m, byName, segments, s.base_tables, s.tables]); // eslint-disable-line react-hooks/exhaustive-deps

  const match = (it: BrowseItem) =>
    !needle || `${it.label} ${it.ai} ${it.key}`.toLowerCase().includes(needle);
  const shownGroups = groups
    .map((g) => ({ ...g, items: g.items.filter(match) }))
    .filter((g) => g.items.length);

  return (
    <Browse>
      <div className="bar">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: K.faint }} />}
          placeholder="Tìm trường, chỉ tiêu, tên AI thấy"
          aria-label="Tìm thành phần"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Chip $tone={declared ? 'green' : 'gray'}>
          {declared ? 'Đã chọn tay' : 'Tự gợi ý'}
        </Chip>
        <span className="mode">
          {declared
            ? 'Admin đã duyệt danh sách này.'
            : 'Lấy tự động mọi cột đã mô tả — nên bấm Gợi ý gọn rồi duyệt.'}
        </span>
        <span className="sp" />
        {onEdit && (
          <Btn type="button" onClick={onEdit}>
            <EditOutlined /> Sửa thành phần
          </Btn>
        )}
      </div>
      <div className="weight">
        <WeightMeter
          n={m.dimensions.length}
          tokens={weight?.tokens}
          scale
        />
        <p
          style={{
            color:
              levelOf(m.dimensions.length) === 'good'
                ? K.muted
                : LEVEL[levelOf(m.dimensions.length)].fg,
          }}
        >
          {weightAdvice(m.dimensions.length, declared)}
        </p>
      </div>
      {!!diagram?.length && (
        <div style={{ margin: '12px 0' }}>
          <ViewDiagram
            rows={diagram}
            members={m}
            byName={byName}
            labelOf={(t) => byName[t]?.label || t}
            onPick={(t) => {
              setQ('');
              setOpen((o) => ({ ...o, [t]: true }));
              scrollTo(`mb-${t}`);
            }}
          />
        </div>
      )}
      <div className="list" role="list" aria-label="Thành phần cho AI">
        {!shownGroups.length ? (
          <div className="empty">
            {needle
              ? `Không có thành phần nào khớp “${q}”.`
              : 'Chủ đề chưa có thành phần nào.'}
          </div>
        ) : (
          shownGroups.map((g) => {
            const isOpen = needle ? true : open[g.id] ?? g.defaultOpen;
            const full = !!needle || all[g.id];
            const items = full ? g.items : g.items.slice(0, ROWS);
            return (
              <section
                className="grp"
                key={g.id}
                id={`mb-${g.id}`}
                role="listitem"
              >
                <button
                  type="button"
                  className="gh"
                  aria-expanded={isOpen}
                  onClick={() => setOpen((o) => ({ ...o, [g.id]: !isOpen }))}
                >
                  <RightOutlined className="car" />
                  {g.title}
                  {g.code && <span className="code">{g.code}</span>}
                  <span className="n">{g.items.length}</span>
                </button>
                {isOpen && (
                  <div className="rows">
                    {items.map((it) => (
                      <div
                        className="row"
                        key={it.key}
                        title={it.title || it.key}
                      >
                        <span
                          className="g"
                          style={{ color: GLYPH[it.kind].color }}
                          aria-hidden
                        >
                          {GLYPH[it.kind].g}
                        </span>
                        <span className="lb">
                          {it.label}
                          {it.own && <span className="own">đã đặt tên</span>}
                        </span>
                        <span className="ai">
                          <b>AI thấy</b>
                          <code>{it.ai}</code>
                        </span>
                      </div>
                    ))}
                    {g.items.length > ROWS && !needle && (
                      <button
                        type="button"
                        className="more"
                        onClick={() => setAll((a) => ({ ...a, [g.id]: !full }))}
                      >
                        {full
                          ? 'Thu gọn'
                          : `+ ${g.items.length - ROWS} ${g.id === '__m' ? 'chỉ tiêu' : g.id === '__s' ? 'quy tắc' : 'trường'} khác`}
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </Browse>
  );
}

interface EditProps {
  s: SubjectLike;
  domain: string;
  byName: Record<string, MemberTable>;
  segments: Segment[];
  onChange: (m: Members | null) => void;
  diagram?: DiagramRow[];
}

/** Chế độ sửa: tự gợi ý, hoặc tự chọn từng thành phần (bắt đầu từ danh sách gợi ý). */
export function MembersEdit({
  s,
  domain,
  byName,
  segments,
  onChange,
  diagram,
}: EditProps) {
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<string | null>(null); // trường đang đổi tên
  const [compacting, setCompacting] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const flip = (k: string) =>
    setOpen((p) => {
      const n = new Set(p);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });
  const suggested = suggestMembers(s, byName, segments);
  const m = s.members ? pruneMembers(s.members, s, byName, segments) : null;
  const needle = q.trim().toLowerCase();
  const isOpen = (k: string) => !!needle || open.has(k);
  const match = (...texts: string[]) =>
    !needle || texts.some((x) => x.toLowerCase().includes(needle));

  const set = (key: 'dimensions' | 'measures' | 'segments', values: string[]) =>
    m && onChange({ ...m, [key]: values });
  const rename = (key: string, label: string) => {
    if (!m) return;
    const labels = { ...(m.labels || {}) };
    if (label.trim()) labels[key] = label.trim();
    else delete labels[key];
    onChange({ ...m, labels });
    setEditing(null);
  };
  // Thông tin từng trường + đề xuất bỏ kèm lý do (API /members/signals — tính từ dữ liệu và khai báo, không gọi AI).
  const [signals, setSignals] = useState<Signals | null>(null);
  const tablesKey = [...s.base_tables, '|', ...s.tables].join(',');
  useEffect(() => {
    if (!s.base_tables.length) return setSignals(null);
    let alive = true;
    api<Signals>(`/api/v1/subject-areas/members/signals?domain=${domain}`, {
      method: 'POST',
      body: JSON.stringify({ base_tables: s.base_tables, tables: s.tables }),
    })
      .then((r) => alive && setSignals(r))
      .catch(() => alive && setSignals(null));
    return () => {
      alive = false;
    };
  }, [domain, tablesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Gợi ý gọn: mở bảng rà soát — mỗi trường đang chọn mà nên bỏ hiện kèm lý do; "chắc chắn thừa" tick sẵn, "cân nhắc"
  // (thông tin cá nhân, chưa mô tả) để người khai tự quyết. Bấm "Bỏ" mới đổi danh sách; Lưu chủ đề mới có tác dụng.
  const current = m || suggested;
  const [review, setReview] = useState<Set<string> | null>(null);
  const candidates = (signals?.suggest || []).filter((x) =>
    current.dimensions.includes(x.member),
  );
  const compact = () => {
    setCompacting(true);
    setReview(new Set(candidates.filter((x) => x.sure).map((x) => x.member)));
    setCompacting(false);
  };
  const applyReview = () => {
    if (!review) return;
    const dimensions = current.dimensions.filter((d) => !review.has(d));
    const labels = Object.fromEntries(
      Object.entries(current.labels || {}).filter(([k]) =>
        dimensions.includes(k),
      ),
    );
    onChange({ ...current, dimensions, labels });
    message.success(
      `Đã bỏ ${review.size} trường — còn ${dimensions.length}. Xem lại rồi bấm Lưu chủ đề.`,
    );
    setReview(null);
  };
  const toggle = (
    key: 'dimensions' | 'measures' | 'segments',
    value: string,
    on: boolean,
  ) =>
    m &&
    set(
      key,
      on
        ? Array.from(new Set([...m[key], value]))
        : m[key].filter((x) => x !== value),
    );

  const tables = [...s.base_tables, ...s.tables];
  // Chỉ tiêu bảng chính trước; chỉ tiêu của bảng đi kèm cũng chọn được (như view Cube gồm measure của nhiều cube —
  // bộ máy gom riêng từng bảng rồi ghép theo cột chia nhóm, không nhân dòng).
  const metrics = [...s.base_tables, ...s.tables].flatMap((t) =>
    (byName[t]?.metrics || []).map((x) => ({
      ...x,
      table: t,
      base: s.base_tables.includes(t),
    })),
  );
  const inside = new Set(tables);
  const usableSegments = segments.filter((r) =>
    r.tables.every((t) => inside.has(t)),
  );

  return (
    <Wrap>
      <Radio.Group
        value={m ? 'manual' : 'auto'}
        optionType="button"
        buttonStyle="solid"
        onChange={(e) =>
          onChange(e.target.value === 'manual' ? suggested : null)
        }
        options={[
          { value: 'auto', label: 'Tự gợi ý' },
          { value: 'manual', label: 'Tự chọn' },
        ]}
      />
      <Tooltip title="Rà danh sách đang chọn: trường thừa (kỹ thuật, ghi không dùng, trùng qua khoá ngoại, gần như trống) tick sẵn; thông tin cá nhân và trường chưa mô tả để bạn cân nhắc.">
        <Btn
          type="button"
          onClick={compact}
          disabled={compacting || !signals}
          style={{ marginLeft: 8 }}
        >
          <ScissorOutlined /> {signals ? 'Gợi ý gọn' : 'Đang đọc dữ liệu…'}
        </Btn>
      </Tooltip>
      <div className="meter">
        <WeightMeter n={current.dimensions.length} scale />
      </div>
      <div style={{ marginTop: 4, fontSize: 13, color: K.muted }}>
        {m
          ? `Đang chọn ${m.dimensions.length} trường · ${m.measures.length} chỉ tiêu · ${m.segments.length} quy tắc. AI chỉ được dùng các thành phần đã tick.`
          : `Hệ thống tự lấy ${suggested.dimensions.length} cột đã mô tả, ${suggested.measures.length} chỉ tiêu của bảng chính và ${suggested.segments.length} quy tắc nằm trong chủ đề. Nên bấm “Gợi ý gọn” rồi duyệt.`}
      </div>
      {!!diagram?.length && (
        <div style={{ marginTop: 12 }}>
          <ViewDiagram
            rows={diagram}
            members={current}
            byName={byName}
            labelOf={(t) => byName[t]?.label || t}
            onPick={(t) => {
              setQ('');
              setOpen((p) => new Set(p).add(t));
              scrollTo(`me-${t}`);
            }}
          />
        </div>
      )}
      {review && (
        <Review aria-label="Rà soát trường nên bỏ">
          <header>
            <div>
              <h4>Đề xuất bỏ {candidates.length} trường</h4>
              <p>
                Tính từ dữ liệu và khai báo. Nhóm “thừa” đã tick sẵn; nhóm “cân
                nhắc” tuỳ bạn — trường hay được hỏi thì giữ.
              </p>
            </div>
            <Btn type="button" $kind="quiet" onClick={() => setReview(null)}>
              Đóng
            </Btn>
          </header>
          {!candidates.length && (
            <div className="none">
              Không còn trường nào nên bỏ — danh sách đã gọn.
            </div>
          )}
          {(
            [
              [true, 'Thừa — nên bỏ'],
              [false, 'Cân nhắc'],
            ] as [boolean, string][]
          ).map(([sure, title]) => {
            const list = candidates.filter((x) => x.sure === sure);
            if (!list.length) return null;
            const on = list.filter((x) => review.has(x.member)).length;
            return (
              <section key={title}>
                <div className="gt">
                  <span>{title}</span>
                  <span className="n">
                    {on}/{list.length}
                  </span>
                  <button
                    type="button"
                    className="lnk"
                    onClick={() =>
                      setReview((r) => {
                        const n = new Set(r || []);
                        list.forEach((x) =>
                          on === list.length
                            ? n.delete(x.member)
                            : n.add(x.member),
                        );
                        return n;
                      })
                    }
                  >
                    {on === list.length ? 'Bỏ tick hết' : 'Tick hết'}
                  </button>
                </div>
                <ul>
                  {list.map((x) => {
                    const [t, c] = x.member.split('.');
                    const col = byName[t]?.columns?.find((y) => y.name === c);
                    return (
                      <li key={x.member}>
                        <Checkbox
                          checked={review.has(x.member)}
                          onChange={(e) =>
                            setReview((r) => {
                              const n = new Set(r || []);
                              e.target.checked
                                ? n.add(x.member)
                                : n.delete(x.member);
                              return n;
                            })
                          }
                        >
                          <span className="f">
                            {current.labels?.[x.member] || col?.label || c}
                          </span>
                          <span className="t">{byName[t]?.label || t}</span>
                        </Checkbox>
                        <span className={`why k-${x.kind}`}>{x.reason}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          <footer>
            <span>
              Còn lại {current.dimensions.length - review.size} trường
              {current.dimensions.length - review.size > GOOD
                ? ` — vẫn trên ${GOOD}, nên bỏ thêm trường ít hỏi`
                : ''}
            </span>
            <Btn
              type="button"
              $kind="primary"
              disabled={!review.size}
              onClick={applyReview}
            >
              Bỏ {review.size} trường
            </Btn>
          </footer>
        </Review>
      )}
      {m && (
        <div style={{ marginTop: 12 }}>
          {m.dimensions.length === 0 && (
            <Callout style={{ marginBottom: 12 }}>
              <span>
                Chưa chọn chiều nào — AI sẽ không lọc hay chia nhóm được trong
                chủ đề này.
              </span>
            </Callout>
          )}
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: K.faint }} />}
            placeholder="Tìm cột, chỉ tiêu, quy tắc"
            aria-label="Tìm thành phần"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ marginBottom: 12 }}
          />
          {tables.map((t) => {
            const cols = (byName[t]?.columns || []).filter((c) =>
              match(c.label, c.name, byName[t]?.label || t),
            );
            if (!cols.length) return null;
            const keys = cols.map((c) => `${t}.${c.name}`);
            const picked = keys.filter((k) => m.dimensions.includes(k)).length;
            return (
              <Box key={t} id={`me-${t}`}>
                <div className="t">
                  <button
                    type="button"
                    className="fold"
                    aria-expanded={isOpen(t)}
                    onClick={() => flip(t)}
                  >
                    <RightOutlined />
                    {byName[t]?.label || t} <span className="code">{t}</span>
                  </button>
                  <span className="n">
                    {picked}/{keys.length}
                  </span>
                  <Btn
                    type="button"
                    $kind="quiet"
                    onClick={() =>
                      set(
                        'dimensions',
                        Array.from(new Set([...m.dimensions, ...keys])),
                      )
                    }
                  >
                    Chọn hết
                  </Btn>
                  <Btn
                    type="button"
                    $kind="quiet"
                    onClick={() =>
                      set(
                        'dimensions',
                        m.dimensions.filter((k) => !keys.includes(k)),
                      )
                    }
                  >
                    Bỏ hết
                  </Btn>
                </div>
                {isOpen(t) && (
                  <Grid>
                    {cols.map((c) => {
                      const key = `${t}.${c.name}`;
                      const on = m.dimensions.includes(key);
                      const own = m.labels?.[key];
                      return (
                        <div className="row" key={key}>
                          <Checkbox
                            checked={on}
                            onChange={(e) =>
                              toggle('dimensions', key, e.target.checked)
                            }
                          >
                            <span className="lbl">
                              {editing === key ? null : (
                                <span>{own || c.label}</span>
                              )}
                              <span className="code">
                                {own ? `gốc: ${c.label} · ` : ''}
                                {c.name}
                              </span>
                              <FieldSignal
                                info={signals?.fields[key]}
                                described={c.described}
                              />
                            </span>
                          </Checkbox>
                          {editing === key ? (
                            <Input
                              size="small"
                              autoFocus
                              defaultValue={own || c.label}
                              aria-label={`Tên hiển thị cho ${c.label}`}
                              onBlur={(e) =>
                                rename(
                                  key,
                                  e.target.value === c.label
                                    ? ''
                                    : e.target.value,
                                )
                              }
                              onPressEnter={(e) =>
                                rename(
                                  key,
                                  e.currentTarget.value === c.label
                                    ? ''
                                    : e.currentTarget.value,
                                )
                              }
                              onKeyDown={(e) =>
                                e.key === 'Escape' && setEditing(null)
                              }
                            />
                          ) : (
                            on && (
                              <button
                                type="button"
                                className="ren"
                                aria-label={`Đổi tên ${c.label}`}
                                title="Đặt tên dễ hiểu cho AI (ví dụ: “Năm thứ mấy của sinh viên”)"
                                onClick={() => setEditing(key)}
                              >
                                <EditOutlined />
                              </button>
                            )
                          )}
                        </div>
                      );
                    })}
                  </Grid>
                )}
              </Box>
            );
          })}
          {metrics.some((x) => match(x.label, x.name)) && (
            <Box>
              <div className="t">
                <button
                  type="button"
                  className="fold"
                  aria-expanded={isOpen('__m')}
                  onClick={() => flip('__m')}
                >
                  <RightOutlined />
                  Chỉ tiêu
                </button>
                <span className="n">
                  {m.measures.length}/{metrics.length}
                </span>
              </div>
              {isOpen('__m') && (
                <Grid>
                  {metrics
                    .filter((x) => match(x.label, x.name))
                    .map((x) => (
                      <Checkbox
                        key={x.name}
                        checked={m.measures.includes(x.name)}
                        onChange={(e) =>
                          toggle('measures', x.name, e.target.checked)
                        }
                      >
                        <span className="lbl">
                          <span>{x.label}</span>
                          <span className="code">
                            {x.name}
                            {!x.base &&
                              ` · ${byName[x.table]?.label || x.table}`}
                          </span>
                        </span>
                      </Checkbox>
                    ))}
                </Grid>
              )}
            </Box>
          )}
          {usableSegments.some((r) => match(r.label, r.name)) && (
            <Box>
              <div className="t">
                <button
                  type="button"
                  className="fold"
                  aria-expanded={isOpen('__s')}
                  onClick={() => flip('__s')}
                >
                  <RightOutlined />
                  Quy tắc
                </button>
                <span className="n">
                  {m.segments.length}/{usableSegments.length}
                </span>
              </div>
              {isOpen('__s') && (
                <Grid>
                  {usableSegments
                    .filter((r) => match(r.label, r.name))
                    .map((r) => (
                      <Checkbox
                        key={r.name}
                        checked={m.segments.includes(r.name)}
                        onChange={(e) =>
                          toggle('segments', r.name, e.target.checked)
                        }
                      >
                        <span className="lbl">
                          <span>{r.label}</span>
                          <span className="code">{r.name}</span>
                        </span>
                      </Checkbox>
                    ))}
                </Grid>
              )}
            </Box>
          )}
        </div>
      )}
    </Wrap>
  );
}
