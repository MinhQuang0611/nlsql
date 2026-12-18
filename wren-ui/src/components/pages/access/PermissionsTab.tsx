import { ReactNode, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Checkbox, Modal, Popover, Select, Tooltip, message } from 'antd';
import CheckOutlined from '@ant-design/icons/CheckOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import StopOutlined from '@ant-design/icons/StopOutlined';
import DownOutlined from '@ant-design/icons/DownOutlined';
import EyeOutlined from '@ant-design/icons/EyeOutlined';
import EyeInvisibleOutlined from '@ant-design/icons/EyeInvisibleOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import UsergroupAddOutlined from '@ant-design/icons/UsergroupAddOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import { K, api, editorName } from '@/components/pages/knowledgeBase/ui';
import {
  Policy,
  RowFilter,
  allRows,
  attrOf,
  attrValue,
  fieldScope,
  groupTone,
  groupsOf,
} from './policy';
import { Account, Head, IconButton, PrimaryButton, Search } from './ui';

// Tab "Quyền dữ liệu" — theo trình sửa quyền của Metabase (PermissionsEditorContent / PermissionsTable /
// PermissionsSelect / EditSandboxingModal): cột trái chọn nhóm; bảng mỗi dòng một chủ đề, mỗi ô là một mức quyền (ô
// vuông màu có biểu tượng + nhãn đậm + mũi tên) bấm ra danh sách; "Lọc theo thuộc tính" mở hộp chọn Cột → Thuộc tính
// người dùng kèm Tóm tắt; đổi xong có thanh "Lưu thay đổi". Mỗi ô ghi vào access_policy của chủ đề (Cube) — một khối
// chính sách cho mỗi nhóm.

export interface SubjectFull {
  id: number;
  name: string;
  label: string;
  description?: string | null;
  base_tables: string[];
  tables: string[];
  default_filters: { table: string; filter: string }[];
  release_words: string[];
  exempt_metrics: string[];
  members?: unknown;
  members_effective?: { dimensions: string[]; measures: string[] } | null;
  instructions?: string | null;
  access_policy?: Policy[];
}

export interface TableOpt {
  name: string;
  label: string;
  columns?: { name: string; label: string; pii?: boolean }[];
  metrics: { name: string; label: string }[];
}

export interface Edge {
  from_table: string;
  to_table: string;
  status: string;
}

type Level = 'open' | 'all' | 'filtered' | 'blocked';
const ANY = '*';

const LEVEL: Record<Level, { label: string; icon: ReactNode; bg: string }> = {
  open: { label: 'Toàn bộ', icon: <CheckOutlined />, bg: '#12b76a' },
  all: { label: 'Toàn bộ', icon: <CheckOutlined />, bg: '#12b76a' },
  filtered: {
    label: 'Lọc theo thuộc tính',
    icon: <FilterOutlined />,
    bg: '#f79009',
  },
  blocked: { label: 'Chặn', icon: <StopOutlined />, bg: '#f04438' },
};

// ── chính sách ↔ ô của lưới ──
const own = (pols: Policy[], g: string) =>
  pols.findIndex((p) => groupsOf(p).includes(g));

function cellOf(
  pols: Policy[],
  g: string,
): { level: Level; policy?: Policy; inherited?: boolean } {
  if (!pols.length) return { level: 'open' };
  const i = own(pols, g);
  if (i >= 0)
    return { level: allRows(pols[i]) ? 'all' : 'filtered', policy: pols[i] };
  if (g !== ANY) {
    const j = own(pols, ANY);
    if (j >= 0)
      return {
        level: allRows(pols[j]) ? 'all' : 'filtered',
        policy: pols[j],
        inherited: true,
      };
  }
  return { level: 'blocked' };
}

/** Chủ đề chưa khai quyền mà bắt đầu khai: giữ "Toàn bộ" cho các nhóm khác (như Cube, khai rồi thì nhóm không có chính
 * sách bị chặn — người không thuộc nhóm nào có tên sẽ bị chặn). */
function materialize(pols: Policy[], groups: string[]): Policy[] {
  if (pols.length) return pols.map((p) => JSON.parse(JSON.stringify(p)));
  return groups
    .filter((g) => g !== ANY)
    .map((g) => ({ group: g, member_level: { includes: '*' as const } }));
}

/** Bản sao chính sách với một khối riêng của nhóm g (tách khỏi khối nhiều nhóm nếu cần). */
function withOwn(pols: Policy[], g: string): [Policy[], number] {
  const next = pols.map((p) => JSON.parse(JSON.stringify(p)) as Policy);
  const i = own(next, g);
  if (i >= 0) {
    const gs = groupsOf(next[i]);
    if (gs.length === 1) return [next, i];
    const rest = gs.filter((x) => x !== g);
    const { group, groups, ...body } = next[i]; // eslint-disable-line @typescript-eslint/no-unused-vars
    next[i] =
      rest.length === 1
        ? { ...body, group: rest[0] }
        : { ...body, groups: rest };
    next.push({ ...JSON.parse(JSON.stringify(body)), group: g });
    return [next, next.length - 1];
  }
  next.push({ group: g, member_level: { includes: '*' } });
  return [next, next.length - 1];
}

function removeGroup(pols: Policy[], g: string): Policy[] {
  return pols
    .map((p) => {
      const gs = groupsOf(p);
      if (!gs.includes(g)) return p;
      const rest = gs.filter((x) => x !== g);
      if (!rest.length) return null;
      const { group, groups, ...body } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
      return rest.length === 1
        ? { ...body, group: rest[0] }
        : { ...body, groups: rest };
    })
    .filter((p): p is Policy => !!p);
}

// ── giao diện ──
const Layout = styled.div`
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 32px;
  align-items: start;
  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const Side = styled.nav`
  position: sticky;
  top: 0;
  .t {
    margin: 4px 0 10px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${K.muted};
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  button {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 9px 12px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    color: ${K.ink2};
    text-align: left;
    cursor: pointer;
  }
  button:hover {
    background: #f2f4f7;
  }
  button[aria-current='true'] {
    background: #fdf0ef;
    color: ${K.brand};
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    flex: none;
  }
  .n {
    margin-left: auto;
    font-size: 12px;
    font-weight: 600;
    color: ${K.faint};
    font-variant-numeric: tabular-nums;
  }
  .note {
    margin-top: 14px;
    font-size: 12.5px;
    line-height: 1.55;
    color: ${K.muted};
  }
`;

const Grid = styled.table`
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  background: #fff;
  border: 1px solid ${K.line};
  border-radius: 8px;
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    text-align: left;
    padding: 12px 16px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: ${K.muted};
    background: ${K.alt};
    border-bottom: 1px solid ${K.line};
  }
  td {
    padding: 10px 16px;
    border-bottom: 1px solid ${K.line};
    vertical-align: middle;
  }
  tbody tr:last-child td {
    border-bottom: 0;
  }
  td.name {
    width: 34%;
    border-right: 1px solid ${K.line};
  }
  td.name b {
    display: block;
    font-size: 14px;
    font-weight: 700;
    color: ${K.ink};
  }
  td.name span {
    font-family: ${K.mono};
    font-size: 12px;
    color: ${K.faint};
  }
`;

const Trigger = styled.button`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 190px;
  padding: 6px 8px;
  margin: -6px -8px;
  border: 0;
  border-radius: 6px;
  background: none;
  font: inherit;
  cursor: pointer;
  &:hover:not(:disabled) {
    background: #f2f4f7;
  }
  &:focus-visible {
    outline: 2px solid ${K.brand};
  }
  &:disabled {
    cursor: default;
    opacity: 0.5;
  }
  .chev {
    margin-left: auto;
    font-size: 11px;
    color: ${K.faint};
  }
  .warn {
    color: #dc6803;
  }
  .sub {
    font-size: 12px;
    font-weight: 400;
    color: ${K.muted};
  }
`;

const Sq = styled.span<{ $bg: string }>`
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 3px;
  background: ${(p) => p.$bg};
  color: #fff;
  font-size: 11px;
`;

const Lab = styled.span`
  font-size: 14px;
  font-weight: 700;
  color: ${K.ink};
  white-space: nowrap;
`;

const Options = styled.ul`
  list-style: none;
  margin: 0;
  padding: 6px 0;
  min-width: 230px;
  li button {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 9px 16px;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  li button:hover,
  li button:focus-visible {
    background: #f2f4f7;
    outline: none;
  }
`;

const Bar = styled.div`
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  padding: 12px 16px;
  border-radius: 8px;
  background: #fffaeb;
  border: 1px solid #fedf89;
  color: #7a2e0e;
  font-size: 14px;
  .msg {
    flex: 1;
  }
  .msg small {
    display: block;
    font-size: 12.5px;
    opacity: 0.85;
  }
  .ghost {
    appearance: none;
    height: 40px;
    padding: 0 16px;
    border: 1px solid #d0d5dd;
    border-radius: 8px;
    background: #fff;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    color: ${K.ink};
    cursor: pointer;
  }
`;

const ModalBody = styled.div`
  display: grid;
  gap: 16px;
  p {
    margin: 0;
    font-size: 14px;
    line-height: 1.55;
    color: ${K.ink2};
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 32px;
    gap: 8px;
    align-items: center;
  }
  .cols.h {
    font-size: 12px;
    font-weight: 700;
    color: ${K.muted};
  }
  .add {
    appearance: none;
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 13.5px;
    font-weight: 700;
    color: ${K.brand};
    cursor: pointer;
  }
  .sum {
    padding: 14px 16px;
    border-radius: 8px;
    background: ${K.alt};
    border: 1px solid ${K.line};
  }
  .sum .t {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${K.muted};
    margin-bottom: 8px;
  }
  .sum div.l {
    display: flex;
    align-items: baseline;
    gap: 10px;
    font-size: 14px;
    line-height: 1.8;
    color: ${K.ink2};
  }
  .sum .anticon {
    color: ${K.muted};
  }
  .sum b {
    color: ${K.ink};
  }
  .fields {
    max-height: 340px;
    overflow-y: auto;
    border: 1px solid ${K.line};
    border-radius: 8px;
    padding: 6px 0;
  }
  .fields .tb {
    padding: 8px 14px 4px;
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${K.muted};
  }
  .fields label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 14px;
    font-size: 14px;
  }
  .fields .pii {
    margin-left: auto;
    font-size: 11.5px;
    color: #b54708;
  }
  .row {
    display: flex;
    gap: 16px;
    align-items: center;
  }
  .link {
    appearance: none;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    color: ${K.brand};
    cursor: pointer;
  }
`;

interface Props {
  subjects: SubjectFull[];
  tables: TableOpt[];
  edges: Edge[];
  users: Account[];
  groups: string[];
  attrKeys: string[];
  reload: () => void;
}

export default function PermissionsTab({
  subjects,
  tables,
  edges,
  users,
  groups,
  attrKeys,
  reload,
}: Props) {
  const allGroups = useMemo(
    () => Array.from(new Set([...groups])).sort(),
    [groups],
  );
  const [group, setGroup] = useState<string>(allGroups[0] || ANY);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<Record<string, Policy[]>>({});
  const [saving, setSaving] = useState(false);
  const [rowModal, setRowModal] = useState<{
    s: SubjectFull;
    filters: RowFilter[];
  } | null>(null);
  const [fieldModal, setFieldModal] = useState<{
    s: SubjectFull;
    checked: Set<string>;
    q: string;
  } | null>(null);
  const [openCell, setOpenCell] = useState<string | null>(null);

  useEffect(() => {
    setDraft(
      Object.fromEntries(
        subjects.map((s) => [
          s.name,
          JSON.parse(JSON.stringify(s.access_policy || [])),
        ]),
      ),
    );
  }, [subjects]);
  useEffect(() => {
    if (!allGroups.includes(group) && group !== ANY)
      setGroup(allGroups[0] || ANY);
  }, [allGroups]); // eslint-disable-line react-hooks/exhaustive-deps

  const byTable = useMemo(
    () => Object.fromEntries(tables.map((t) => [t.name, t])),
    [tables],
  );
  const colLabel = (m: string) => {
    const [t, c] = m.split('.');
    const col = byTable[t]?.columns?.find((x) => x.name === c);
    return col
      ? { table: byTable[t].label || t, field: col.label || c, pii: !!col.pii }
      : null;
  };
  const memberLabel = (m: string) =>
    colLabel(m)?.field ||
    tables.flatMap((t) => t.metrics).find((x) => x.name === m)?.label ||
    m;

  const changed = subjects.filter(
    (s) =>
      JSON.stringify(s.access_policy || []) !==
      JSON.stringify(draft[s.name] || []),
  );
  const firstTime = changed.filter(
    (s) => !(s.access_policy || []).length && (draft[s.name] || []).length,
  );
  const members = (g: string) =>
    g === ANY ? users.length : users.filter((u) => u.groups.includes(g)).length;
  const shown = subjects.filter(
    (s) =>
      !q.trim() ||
      `${s.label} ${s.name}`.toLowerCase().includes(q.trim().toLowerCase()),
  );

  const update = (s: SubjectFull, f: (pols: Policy[]) => Policy[]) =>
    setDraft((d) => ({
      ...d,
      [s.name]: f(materialize(d[s.name] || [], allGroups)),
    }));

  const setRows = (s: SubjectFull, level: 'all' | 'blocked') => {
    setOpenCell(null);
    if (level === 'blocked')
      return update(s, (pols) => removeGroup(pols, group));
    update(s, (pols) => {
      const [next, i] = withOwn(pols, group);
      delete next[i].row_level;
      return next;
    });
  };

  const pii = (s: SubjectFull) =>
    [...(s.members_effective?.dimensions || [])].filter(
      (m) => colLabel(m)?.pii,
    );
  const allMembers = (s: SubjectFull) => [
    ...(s.members_effective?.dimensions || []),
    ...(s.members_effective?.measures || []),
  ];

  const setFields = (s: SubjectFull, excludes: string[]) => {
    setOpenCell(null);
    update(s, (pols) => {
      const [next, i] = withOwn(pols, group);
      next[i].member_level = excludes.length
        ? { includes: '*', excludes }
        : { includes: '*' };
      return next;
    });
  };

  // bảng nối được từ bảng của chủ đề theo quan hệ đã duyệt — cột để lọc dòng (như field của access_filter Looker)
  const columnOptions = (s: SubjectFull) => {
    const reach = new Set<string>([...s.base_tables, ...s.tables]);
    let grew = true;
    while (grew) {
      grew = false;
      edges.forEach((e) => {
        if (
          e.status === 'approved' &&
          reach.has(e.from_table) &&
          !reach.has(e.to_table)
        ) {
          reach.add(e.to_table);
          grew = true;
        }
      });
    }
    return Array.from(reach)
      .filter((t) => byTable[t])
      .map((t) => ({
        label: byTable[t].label || t,
        options: (byTable[t].columns || []).map((c) => ({
          value: `${t}.${c.name}`,
          label: `${c.label || c.name}`,
        })),
      }));
  };

  const save = async () => {
    setSaving(true);
    try {
      for (const s of changed) {
        const body = {
          name: s.name,
          label: s.label,
          description: s.description ?? null,
          base_tables: s.base_tables,
          tables: s.tables,
          default_filters: (s.default_filters || []).map(
            ({ table, filter }) => ({ table, filter }),
          ),
          release_words: s.release_words || [],
          exempt_metrics: s.exempt_metrics || [],
          members: s.members ?? null,
          instructions: s.instructions ?? null,
          access_policy: draft[s.name] || [],
          updated_by: editorName(),
        };
        await api(`/api/v1/subject-areas/${s.id}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      }
      message.success(`Đã lưu quyền của ${changed.length} chủ đề.`);
      reload();
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const optionRow = (
    level: Level,
    label: string,
    onClick: () => void,
    icon?: ReactNode,
    bg?: string,
  ) => (
    <li key={label}>
      <button type="button" onClick={onClick}>
        <Sq $bg={bg || LEVEL[level].bg}>{icon || LEVEL[level].icon}</Sq>
        <Lab>{label}</Lab>
      </button>
    </li>
  );

  const rowCell = (s: SubjectFull) => {
    const pols = draft[s.name] || [];
    const c = cellOf(pols, group);
    const key = `r:${s.name}`;
    const anyAll =
      group !== ANY &&
      pols.some((p) => groupsOf(p).includes(ANY) && allRows(p));
    const filters = c.policy?.row_level?.filters || [];
    return (
      <Popover
        trigger="click"
        placement="bottomLeft"
        visible={openCell === key}
        onVisibleChange={(v) => setOpenCell(v ? key : null)}
        overlayInnerStyle={{ padding: 0 }}
        content={
          <Options role="listbox">
            {optionRow('all', 'Toàn bộ', () => setRows(s, 'all'))}
            {optionRow('filtered', 'Lọc theo thuộc tính…', () => {
              setOpenCell(null);
              setRowModal({
                s,
                filters: filters.length
                  ? filters
                  : [{ member: '', operator: 'equals', values: [] }],
              });
            })}
            {optionRow('blocked', 'Chặn', () => setRows(s, 'blocked'))}
          </Options>
        }
      >
        <Trigger type="button" aria-haspopup="listbox">
          <Sq $bg={LEVEL[c.level].bg}>{LEVEL[c.level].icon}</Sq>
          <span style={{ display: 'grid', textAlign: 'left' }}>
            <Lab>{LEVEL[c.level].label}</Lab>
            {c.level === 'filtered' && (
              <span className="sub">
                theo{' '}
                {Array.from(
                  new Set(
                    filters
                      .flatMap((f) => (f.values || []).map(attrOf))
                      .filter(Boolean),
                  ),
                ).join(', ')}
              </span>
            )}
          </span>
          {c.level === 'open' && (
            <Tooltip title="Chủ đề chưa khai quyền — mọi tài khoản đều xem toàn bộ. Đổi một ô là bắt đầu khai cho chủ đề này.">
              <WarningOutlined className="warn" />
            </Tooltip>
          )}
          {c.inherited && (
            <Tooltip title="Theo quyền của nhóm “mọi người” (*).">
              <span className="sub">(từ *)</span>
            </Tooltip>
          )}
          {anyAll && c.level !== 'all' && (
            <Tooltip title="Nhóm “mọi người” (*) đang thấy mọi dòng — người trong nhóm này vẫn thấy theo quyền rộng hơn đó.">
              <WarningOutlined className="warn" />
            </Tooltip>
          )}
          <DownOutlined className="chev" />
        </Trigger>
      </Popover>
    );
  };

  const fieldCell = (s: SubjectFull) => {
    const pols = draft[s.name] || [];
    const c = cellOf(pols, group);
    const key = `f:${s.name}`;
    const fs = c.policy ? fieldScope(c.policy) : { kind: 'all' as const };
    const blocked = c.level === 'blocked';
    const n = pii(s).length;
    const label =
      fs.kind === 'all'
        ? 'Mọi trường'
        : fs.kind === 'except'
          ? `Ẩn ${fs.members.length} trường`
          : fs.kind === 'only'
            ? `Chỉ ${fs.members.length} trường`
            : 'Không trường nào';
    const full = fs.kind === 'all';
    return (
      <Popover
        trigger="click"
        placement="bottomLeft"
        visible={openCell === key}
        onVisibleChange={(v) => setOpenCell(v && !blocked ? key : null)}
        overlayInnerStyle={{ padding: 0 }}
        content={
          <Options role="listbox">
            {optionRow(
              'all',
              'Mọi trường',
              () => setFields(s, []),
              <EyeOutlined />,
            )}
            {n > 0 &&
              optionRow(
                'filtered',
                `Ẩn trường cá nhân (${n})`,
                () => setFields(s, pii(s)),
                <EyeInvisibleOutlined />,
              )}
            {optionRow(
              'filtered',
              'Tuỳ chọn…',
              () => {
                setOpenCell(null);
                const hide =
                  fs.kind === 'except'
                    ? new Set(fs.members)
                    : new Set<string>();
                setFieldModal({
                  s,
                  checked: new Set(allMembers(s).filter((m) => !hide.has(m))),
                  q: '',
                });
              },
              <EyeInvisibleOutlined />,
              '#667085',
            )}
          </Options>
        }
      >
        <Trigger type="button" aria-haspopup="listbox" disabled={blocked}>
          {blocked ? (
            <span className="sub">—</span>
          ) : (
            <>
              <Sq $bg={full ? '#12b76a' : '#f79009'}>
                {full ? <EyeOutlined /> : <EyeInvisibleOutlined />}
              </Sq>
              <Lab>{label}</Lab>
              <DownOutlined className="chev" />
            </>
          )}
        </Trigger>
      </Popover>
    );
  };

  const validRows = rowModal?.filters.every(
    (f) => f.member && (f.values || []).length,
  );

  return (
    <>
      <Head>
        <h2>Quyền dữ liệu</h2>
        <p>
          Chọn một nhóm rồi đặt quyền cho từng chủ đề: thấy toàn bộ, chỉ các
          dòng khớp thuộc tính của người hỏi, hay bị chặn — và được xem những
          trường nào. Như <code>access_policy</code> của view trong Cube: chủ đề
          đã khai thì nhóm không có quyền sẽ bị chặn.
        </p>
      </Head>
      {changed.length > 0 && (
        <Bar role="status">
          <span className="msg">
            Bạn đã đổi quyền của {changed.length} chủ đề.
            {firstTime.length > 0 && (
              <small>
                {firstTime.map((s) => s.label).join(', ')} lần đầu khai quyền:
                người không thuộc nhóm nào có quyền sẽ bị chặn.
              </small>
            )}
          </span>
          <button
            type="button"
            className="ghost"
            onClick={() =>
              setDraft(
                Object.fromEntries(
                  subjects.map((s) => [
                    s.name,
                    JSON.parse(JSON.stringify(s.access_policy || [])),
                  ]),
                ),
              )
            }
          >
            Huỷ
          </button>
          <PrimaryButton type="button" disabled={saving} onClick={save}>
            {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
          </PrimaryButton>
        </Bar>
      )}
      <Layout>
        <Side aria-label="Nhóm">
          <div className="t">Nhóm</div>
          <ul>
            {[...allGroups, ANY].map((g) => (
              <li key={g}>
                <button
                  type="button"
                  aria-current={group === g}
                  onClick={() => setGroup(g)}
                >
                  <span
                    className="dot"
                    style={{
                      background: g === ANY ? '#98a2b3' : groupTone(g).ink,
                    }}
                  />
                  {g === ANY ? 'Mọi người (*)' : g}
                  <span className="n">{members(g)}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="note">
            “Mọi người” áp cho mọi tài khoản, kể cả người chưa thuộc nhóm nào.
            Thêm nhóm mới ở tab Người dùng.
          </div>
        </Side>
        <div>
          <Search style={{ width: 280, marginBottom: 12 }}>
            <SearchOutlined />
            <input
              value={q}
              placeholder="Tìm chủ đề…"
              onChange={(e) => setQ(e.target.value)}
              aria-label="Tìm chủ đề"
            />
          </Search>
          <Grid>
            <thead>
              <tr>
                <th>Chủ đề</th>
                <th>Xem dữ liệu</th>
                <th>Trường được xem</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id}>
                  <td className="name">
                    <b>{s.label}</b>
                    <span>{s.name}</span>
                  </td>
                  <td>{rowCell(s)}</td>
                  <td>{fieldCell(s)}</td>
                </tr>
              ))}
            </tbody>
          </Grid>
        </div>
      </Layout>

      <Modal
        visible={!!rowModal}
        title={
          rowModal
            ? `Lọc dòng · nhóm ${group === ANY ? 'mọi người' : group}`
            : ''
        }
        onCancel={() => setRowModal(null)}
        okText="Lưu"
        cancelText="Huỷ"
        okButtonProps={{ disabled: !validRows }}
        width={620}
        destroyOnClose
        onOk={() => {
          if (!rowModal) return;
          const flts = rowModal.filters;
          update(rowModal.s, (pols) => {
            const [next, i] = withOwn(pols, group);
            next[i].row_level = {
              filters: flts.map((f) => ({
                member: f.member,
                operator: 'equals',
                values: f.values,
              })),
            };
            return next;
          });
          setRowModal(null);
        }}
      >
        {rowModal && (
          <ModalBody>
            <p>
              Người trong nhóm này chỉ thấy các dòng của chủ đề “
              {rowModal.s.label}” có cột đã chọn khớp với giá trị thuộc tính của
              họ.
            </p>
            <div className="cols h">
              <span>Cột</span>
              <span>Thuộc tính người dùng</span>
              <span />
            </div>
            {rowModal.filters.map((f, i) => {
              const attr =
                (f.values || []).map(attrOf).find(Boolean) || undefined;
              const setF = (nf: RowFilter) =>
                setRowModal({
                  ...rowModal,
                  filters: rowModal.filters.map((x, j) => (j === i ? nf : x)),
                });
              return (
                <div key={i} className="cols">
                  <Select
                    showSearch
                    value={f.member || undefined}
                    placeholder="Chọn cột"
                    optionFilterProp="label"
                    options={columnOptions(rowModal.s)}
                    onChange={(member: string) => setF({ ...f, member })}
                  />
                  <Select
                    showSearch
                    value={attr}
                    placeholder="vd don_vi"
                    filterOption={false}
                    onSearch={(text) =>
                      text && setF({ ...f, values: [attrValue(text)] })
                    }
                    onChange={(k: string) =>
                      setF({ ...f, values: [attrValue(k)] })
                    }
                    options={Array.from(
                      new Set([...attrKeys, ...(attr ? [attr] : [])]),
                    ).map((k) => ({ value: k, label: k }))}
                  />
                  <IconButton
                    type="button"
                    aria-label="Bỏ điều kiện"
                    disabled={rowModal.filters.length === 1}
                    onClick={() =>
                      setRowModal({
                        ...rowModal,
                        filters: rowModal.filters.filter((_, j) => j !== i),
                      })
                    }
                  >
                    <DeleteOutlined />
                  </IconButton>
                </div>
              );
            })}
            <button
              type="button"
              className="add"
              onClick={() =>
                setRowModal({
                  ...rowModal,
                  filters: [
                    ...rowModal.filters,
                    { member: '', operator: 'equals', values: [] },
                  ],
                })
              }
            >
              <PlusOutlined /> Thêm điều kiện
            </button>
            {validRows && (
              <div className="sum">
                <div className="t">Tóm tắt</div>
                <div className="l">
                  <UsergroupAddOutlined />
                  <span>
                    Người trong nhóm{' '}
                    <b>{group === ANY ? 'mọi người' : group}</b> được xem
                  </span>
                </div>
                <div className="l">
                  <TableOutlined />
                  <span>
                    các dòng của chủ đề <b>{rowModal.s.label}</b>
                  </span>
                </div>
                {rowModal.filters.map((f, i) => {
                  const l = colLabel(f.member);
                  return (
                    <div key={i} className="l">
                      <FilterOutlined />
                      <span>
                        {i === 0 ? 'có' : 'và'}{' '}
                        <b>{l ? `${l.table} › ${l.field}` : f.member}</b> bằng{' '}
                        <b>{(f.values || []).map(attrOf).join(', ')}</b> của họ
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </ModalBody>
        )}
      </Modal>

      <Modal
        visible={!!fieldModal}
        title={fieldModal ? `Trường được xem · ${fieldModal.s.label}` : ''}
        onCancel={() => setFieldModal(null)}
        okText="Lưu"
        cancelText="Huỷ"
        width={560}
        destroyOnClose
        onOk={() => {
          if (!fieldModal) return;
          setFields(
            fieldModal.s,
            allMembers(fieldModal.s).filter((m) => !fieldModal.checked.has(m)),
          );
          setFieldModal(null);
        }}
      >
        {fieldModal && (
          <ModalBody>
            <p>
              Nhóm <b>{group === ANY ? 'mọi người' : group}</b> chỉ thấy các
              trường được đánh dấu. Trường bỏ chọn bị bỏ khỏi danh sách AI đọc
              và khỏi trang Khám phá.
            </p>
            <div className="row">
              <Search style={{ flex: 1, height: 36 }}>
                <SearchOutlined />
                <input
                  value={fieldModal.q}
                  placeholder="Tìm trường…"
                  onChange={(e) =>
                    setFieldModal({ ...fieldModal, q: e.target.value })
                  }
                />
              </Search>
              <button
                type="button"
                className="link"
                onClick={() =>
                  setFieldModal({
                    ...fieldModal,
                    checked: new Set(allMembers(fieldModal.s)),
                  })
                }
              >
                Chọn hết
              </button>
              <button
                type="button"
                className="link"
                onClick={() => {
                  const next = new Set(fieldModal.checked);
                  pii(fieldModal.s).forEach((m) => next.delete(m));
                  setFieldModal({ ...fieldModal, checked: next });
                }}
              >
                Bỏ trường cá nhân
              </button>
            </div>
            <div className="fields">
              {(() => {
                const needle = fieldModal.q.trim().toLowerCase();
                const groupsByTable: Record<string, string[]> = {};
                allMembers(fieldModal.s)
                  .filter(
                    (m) =>
                      !needle || memberLabel(m).toLowerCase().includes(needle),
                  )
                  .forEach((m) => {
                    const t = colLabel(m)?.table || 'Chỉ tiêu';
                    (groupsByTable[t] = groupsByTable[t] || []).push(m);
                  });
                return Object.entries(groupsByTable).map(([t, ms]) => (
                  <div key={t}>
                    <div className="tb">{t}</div>
                    {ms.map((m) => (
                      <label key={m}>
                        <Checkbox
                          checked={fieldModal.checked.has(m)}
                          onChange={(e) => {
                            const next = new Set(fieldModal.checked);
                            if (e.target.checked) next.add(m);
                            else next.delete(m);
                            setFieldModal({ ...fieldModal, checked: next });
                          }}
                        />
                        {memberLabel(m)}
                        {colLabel(m)?.pii && (
                          <span className="pii">cá nhân</span>
                        )}
                      </label>
                    ))}
                  </div>
                ));
              })()}
            </div>
          </ModalBody>
        )}
      </Modal>
    </>
  );
}
