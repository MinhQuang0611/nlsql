import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Popconfirm, Select, Spin, Tooltip, message } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import AppstoreOutlined from '@ant-design/icons/AppstoreOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import RightOutlined from '@ant-design/icons/RightOutlined';
import { TypeIcon } from '@/components/pages/semanticLayer/members';
import {
  ColumnDict,
  NAME_PATTERN,
  OPS,
  getTable,
  toSlug,
} from '@/components/pages/semanticLayer/api';
import {
  Blank,
  Btn,
  Callout,
  Chip,
  Chips,
  DetailHead,
  Field,
  Item,
  K,
  Pane,
  SaveBar,
  Section,
  Sentence,
  Sheet,
  Split,
  api,
  editorName,
  fold,
  formatTime,
} from './ui';
import {
  MemberColumn,
  Members,
  MembersEdit,
  MembersBrowse,
  Segment,
  pruneMembers,
} from './ViewMembers';
import ViewExamples, { Preview, ViewQuery } from './ViewExamples';
import SubjectTry from './SubjectTry';
import AccessPolicyTab from './AccessPolicyTab';
import { Policy } from '@/components/pages/access/policy';
import {
  LEVEL,
  Weight,
  WeightDot,
  WeightMeter,
  levelOf,
} from './SubjectWeight';

// Chủ đề (bảng subject_area, API /api/v1/subject-areas): nhóm bảng hay hỏi cùng nhau + điều kiện mặc định cho cả nhóm.
// Giống explore của Looker (bảng gốc + join, always_filter có "unless") và view của Cube (gom cube, lọc sẵn).
// Luồng hỏi đáp đọc qua semantic/dictionary.py → subject_defaults.
interface DefaultRef {
  table: string;
  filter: string;
  expr?: string | null;
  description?: string | null;
  missing?: boolean;
}

interface Subject {
  id?: number;
  name: string;
  label: string;
  description?: string | null;
  base_tables: string[];
  tables: string[];
  default_filters: DefaultRef[];
  release_words: string[];
  exempt_metrics: string[];
  members?: Members | null; // thành phần đưa ra cho AI; null = tự gợi ý
  members_effective?: Members | null; // thành phần đang dùng (API tính)
  weight?: Weight | null; // số trường / token AI phải đọc (API tính)
  instructions?: string | null; // hướng dẫn cho AI — luôn vào prompt lập phiếu của chủ đề
  access_policy?: Policy[]; // phân quyền dữ liệu — access_policy của view Cube (semantic/access.py)
  updated_by?: string | null;
  updated_at?: string;
}

interface OptFilter {
  name: string;
  description: string;
  expr: string;
  mode: string;
  conditions: {
    column: string;
    op: string;
    values: (string | number | boolean)[];
  }[];
  usable: boolean;
}

interface TableOption {
  name: string;
  label: string;
  filters: OptFilter[];
  metrics: { name: string; label: string }[];
  columns?: MemberColumn[];
}

interface Edge {
  from_table: string;
  from_column: string;
  to_table: string;
  to_column: string;
  status: string;
  cardinality?: string;
}

interface TreeNode {
  table: string;
  depth: number;
  via?: Edge;
  fanout?: boolean; // đi ngược quan hệ nhiều → một: một dòng bảng trên ứng với nhiều dòng bảng dưới
}

const BASE = '/api/v1/subject-areas';
const SEP = '::';
const NO_VALUE_OPS = new Set(['IS NULL', 'IS NOT NULL']);
const RELEASE_DEFAULT = [
  'toàn bộ',
  'tất cả',
  'từ trước đến nay',
  'mọi trạng thái',
];

const emptySubject = (): Subject => ({
  name: '',
  label: '',
  description: '',
  base_tables: [],
  tables: [],
  default_filters: [],
  release_words: RELEASE_DEFAULT.slice(),
  exempt_metrics: [],
  members: null,
});

const opLabel = (op: string) => OPS.find((o) => o.value === op)?.label || op;

// Cây nối: gốc là các bảng chính, mỗi bảng đi kèm treo dưới bảng nối tới nó qua quan hệ đã duyệt, chọn đường "rẻ" nhất:
// nối theo chiều nhiều → một (sang bảng danh mục) rẻ; nối ngược một → nhiều chỉ hợp lý ngay từ bảng chính (bảng cầu như
// lớp – sinh viên), đi ngược từ bảng danh mục (ngành → mọi lớp của ngành) thì phạt nặng — sai nghĩa, dễ nhân dòng.
const COST_FORWARD = 1;
const COST_FANOUT_BASE = 5;
const COST_FANOUT_OTHER = 20; // + 5 cho mỗi bậc xa bảng chính: sinh viên → lớp của sinh viên hơn khoá → mọi lớp của khoá

function joinTree(s: Pick<Subject, 'base_tables' | 'tables'>, edges: Edge[]) {
  const inside = new Set([...s.base_tables, ...s.tables]);
  const base = new Set(s.base_tables);
  const approved = edges.filter(
    (e) =>
      e.status === 'approved' &&
      inside.has(e.from_table) &&
      inside.has(e.to_table),
  );
  const cost: Record<string, number> = {};
  const hops: Record<string, number> = {};
  const parent: Record<string, TreeNode & { from: string }> = {};
  s.base_tables.forEach((t) => {
    cost[t] = 0;
    hops[t] = 0;
  });
  // Đồ thị nhỏ (≤ vài chục bảng): nới dần đến khi không đổi.
  for (let changed = true, round = 0; changed && round < 50; round++) {
    changed = false;
    approved.forEach((e) => {
      [
        { from: e.from_table, to: e.to_table, fanout: false },
        { from: e.to_table, to: e.from_table, fanout: true },
      ].forEach(({ from, to, fanout }) => {
        if (cost[from] === undefined || base.has(to)) return;
        const step = !fanout
          ? COST_FORWARD
          : base.has(from)
            ? COST_FANOUT_BASE
            : COST_FANOUT_OTHER + 5 * hops[from];
        const next = cost[from] + step;
        if (cost[to] === undefined || next < cost[to]) {
          cost[to] = next;
          hops[to] = hops[from] + 1;
          parent[to] = { table: to, depth: 0, via: e, fanout, from };
          changed = true;
        }
      });
    });
  }
  const children: Record<string, TreeNode[]> = {};
  Object.values(parent)
    .sort(
      (a, b) =>
        Number(a.fanout) - Number(b.fanout) ||
        cost[a.table] - cost[b.table] ||
        a.table.localeCompare(b.table),
    )
    .forEach((n) => (children[n.from] = children[n.from] || []).push(n));
  const rows: TreeNode[] = [];
  const walk = (t: string, depth: number, node?: TreeNode) => {
    rows.push({ ...(node || { table: t }), table: t, depth });
    (children[t] || []).forEach((c) => walk(c.table, depth + 1, c));
  };
  s.base_tables.forEach((t) => walk(t, 0));
  const unreachable = s.tables.filter((t) => cost[t] === undefined);
  return { rows, unreachable };
}

const Tree = styled.div`
  border: 1px solid ${K.line};
  border-radius: 10px;
  overflow: hidden;
  .node {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 9px 14px;
    min-height: 48px;
  }
  .node + .node {
    border-top: 1px solid ${K.line};
  }
  .node.base {
    background: #fcfcfd;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .elbow {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    margin-top: -8px;
    border-left: 1.5px solid #d0d5dd;
    border-bottom: 1.5px solid #d0d5dd;
    border-bottom-left-radius: 4px;
  }
  .ti {
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    display: inline-grid;
    place-items: center;
    border-radius: 6px;
    font-size: 12px;
    color: ${K.ink2};
    background: #f2f4f7;
    border: 1px solid ${K.line};
  }
  .base .ti {
    color: ${K.orange};
    background: ${K.orangeSoft};
    border-color: #f9dbaf;
  }
  .txt {
    min-width: 0;
  }
  .vi {
    display: block;
    font-size: 14px;
    font-weight: 500;
    color: ${K.ink};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  a.vi:hover {
    color: ${K.brand};
  }
  .code {
    display: block;
    font-family: ${K.mono};
    font-size: 11.5px;
    color: ${K.muted};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rel {
    font-size: 12.5px;
    color: ${K.muted};
    text-align: right;
    white-space: nowrap;
  }
  .rel .on {
    display: block;
    font-family: ${K.mono};
    font-size: 11.5px;
  }
  .rel.fan {
    color: ${K.warn};
  }
  .pill {
    font-size: 12px;
    font-weight: 500;
    color: ${K.orange};
    background: ${K.orangeSoft};
    border-radius: 999px;
    padding: 2px 9px;
    white-space: nowrap;
  }
  @media (max-width: 640px) {
    .node {
      grid-template-columns: minmax(0, 1fr);
    }
    .rel {
      text-align: left;
    }
  }
`;

const Steps = styled.ol`
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
  counter-reset: s;
  li {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr);
    gap: 10px;
    font-size: 14px;
    line-height: 1.55;
    color: ${K.ink};
  }
  li::before {
    counter-increment: s;
    content: counter(s);
    width: 22px;
    height: 22px;
    display: inline-grid;
    place-items: center;
    border-radius: 50%;
    font-size: 11.5px;
    font-weight: 600;
    color: ${K.ink2};
    background: #f2f4f7;
  }
  .sub {
    display: block;
    margin-top: 6px;
  }
  .muted {
    color: ${K.muted};
    font-size: 13px;
  }
`;

// Dải tóm tắt đầu chủ đề — điểm nhìn chính: chủ đề gồm gì, AI thấy bao nhiêu, đã có câu mẫu chưa, mặc định ra sao. Mỗi ô
// bấm được, nhảy tới tab tương ứng.
const Summary = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  margin-bottom: 16px;
  background: #fff;
  border: 1px solid ${K.line};
  border-radius: 12px;
  overflow: hidden;
  > button {
    appearance: none;
    display: grid;
    align-content: start;
    gap: 4px;
    min-width: 0;
    padding: 14px 18px;
    border: 0;
    border-left: 1px solid ${K.line};
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: background 0.12s cubic-bezier(0.23, 1, 0.32, 1);
  }
  > button:first-child {
    border-left: 0;
  }
  > button:hover {
    background: ${K.alt};
  }
  > button:focus-visible {
    outline: 2px solid ${K.blue};
    outline-offset: -2px;
  }
  .k {
    font-size: 12px;
    font-weight: 500;
    color: ${K.muted};
  }
  .v {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
    color: ${K.ink};
    font-variant-numeric: tabular-nums;
  }
  .v.text {
    font-size: 15px;
    letter-spacing: -0.005em;
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .s {
    font-size: 12px;
    color: ${K.faint};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .s.warn {
    color: ${K.warn};
  }
  @media (max-width: 720px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    > button {
      border-left: 0;
      border-top: 1px solid ${K.line};
    }
    > button:nth-child(-n + 2) {
      border-top: 0;
    }
    > button:nth-child(even) {
      border-left: 1px solid ${K.line};
    }
  }
`;

const Tabs = styled.div`
  display: flex;
  gap: 4px;
  margin-bottom: 16px;
  border-bottom: 1px solid ${K.line};
  overflow-x: auto;
  > button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    margin-bottom: -1px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    font: inherit;
    font-size: 14px;
    font-weight: 500;
    color: ${K.muted};
    white-space: nowrap;
    cursor: pointer;
  }
  > button:hover {
    color: ${K.ink};
  }
  > button[aria-selected='true'] {
    color: ${K.ink};
    font-weight: 600;
    border-bottom-color: ${K.brand};
  }
  > button:focus-visible {
    outline: 2px solid ${K.blue};
    outline-offset: -2px;
    border-radius: 6px 6px 0 0;
  }
  .n {
    min-width: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: #f2f4f7;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 18px;
    color: ${K.ink2};
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
`;

const Overview = styled.div`
  display: grid;
  gap: 16px;
  .side {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    align-items: stretch;
  }
  @media (max-width: 900px) {
    .side {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .card {
    background: #fff;
    border: 1px solid ${K.line};
    border-radius: 12px;
    padding: 16px 18px;
  }
  .card h4 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 0 10px;
    font-size: 14px;
    font-weight: 600;
    color: ${K.ink};
  }
  .link {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    color: ${K.blue};
    cursor: pointer;
  }
  .link .anticon {
    font-size: 9px;
  }
  .note {
    margin-top: 10px;
    font-size: 12.5px;
    line-height: 1.55;
    color: ${K.muted};
  }
  .guide-text {
    white-space: pre-wrap;
    font-size: 13.5px;
    line-height: 1.6;
    color: ${K.ink};
    max-height: 220px;
    overflow: auto;
  }
  .qs {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .qs li {
    padding: 8px 0;
    font-size: 13.5px;
    line-height: 1.45;
    color: ${K.ink};
  }
  .qs li + li {
    border-top: 1px solid ${K.line};
  }
  .muted {
    font-size: 13.5px;
    color: ${K.muted};
  }
`;

type DetailTab =
  | 'overview'
  | 'members'
  | 'examples'
  | 'try'
  | 'defaults'
  | 'access';

const Twin = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: start;
  gap: 16px;
  @media (max-width: 760px) {
    grid-template-columns: 1fr;
  }
`;

// Mở thẳng một chủ đề ở tab Hỏi thử / Câu hỏi mẫu — từ trang "Câu hỏi cần xem" (câu bị báo sai → hỏi thử lại, hoặc lưu
// phiếu đúng thành câu mẫu). Đổi `nonce` để mở lại.
export interface SubjectFocus {
  subject: string; // tên mã chủ đề (view)
  tab: 'try' | 'examples' | 'access';
  question: string;
  query?: ViewQuery | null;
  nonce: number;
}

interface Props {
  domain: string;
  domains: string[];
  onDomain: (d: string) => void;
  onCount?: (n: number) => void;
  focus?: SubjectFocus | null;
}

export default function SubjectAreasTab({ domain, onCount, focus }: Props) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [options, setOptions] = useState<TableOption[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [cols, setCols] = useState<Record<string, ColumnDict[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<Subject | null>(null);
  const [saving, setSaving] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  // Hỏi thử → "Lưu thành câu mẫu": mở khung thêm câu mẫu với câu hỏi + phiếu AI vừa lập
  const [seed, setSeed] = useState<{
    question: string;
    query: ViewQuery;
    preview?: Preview | null;
    nonce: number;
  } | null>(null);
  const [examples, setExamples] = useState<
    { id: number; question: string }[] | null
  >(null);
  // Hỏi thử mở sẵn một câu (từ trang Câu hỏi cần xem)
  const [tryInit, setTryInit] = useState<{
    question: string;
    nonce: number;
  } | null>(null);
  const pendingFocus = useRef<SubjectFocus | null>(null);
  const requested = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, opts, segs] = await Promise.all([
        api<Subject[]>(`${BASE}?domain=${domain}`),
        api<TableOption[]>(`${BASE}/options?domain=${domain}`),
        api<Segment[]>(`${BASE}/segments?domain=${domain}`).catch(
          () => [] as Segment[],
        ),
      ]);
      setSubjects(list);
      setOptions(opts);
      setSegments(segs);
      onCount?.(list.length);
      return list;
    } catch (e) {
      setError(e.message);
      return [] as Subject[];
    } finally {
      setLoading(false);
    }
  }, [domain, onCount]);

  useEffect(() => {
    setSelected(null);
    setDraft(null);
    load();
    api<{ edges: Edge[] }>(`/api/v1/dictionary/${domain}/graph`)
      .then((g) => setEdges(g.edges || []))
      .catch(() => setEdges([]));
  }, [domain, load]);

  const loadCols = useCallback(
    (table: string) => {
      if (!table || requested.current.has(`${domain}:${table}`)) return;
      requested.current.add(`${domain}:${table}`);
      getTable(domain, table)
        .then((d) => setCols((p) => ({ ...p, [table]: d.columns || [] })))
        .catch(() => setCols((p) => ({ ...p, [table]: [] })));
    },
    [domain],
  );

  const byName = useMemo(
    () => Object.fromEntries(options.map((t) => [t.name, t])),
    [options],
  );
  const labelOf = (t: string) => byName[t]?.label || t;

  const shown = useMemo(() => {
    const needle = fold(q);
    return subjects.filter(
      (s) =>
        !needle ||
        fold(
          `${s.label} ${s.name} ${s.description || ''} ${[...s.base_tables, ...s.tables].map(labelOf).join(' ')}`,
        ).includes(needle),
    );
  }, [subjects, q, byName]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (draft && !draft.id) return;
    if (!shown.length) return;
    if (selected == null || !shown.some((s) => s.id === selected))
      setSelected(shown[0].id ?? null);
  }, [shown, selected, draft]);

  const current = subjects.find((s) => s.id === selected) || null;
  const view = draft || current;

  useEffect(() => {
    view?.default_filters.forEach((f) => loadCols(f.table));
  }, [view, loadCols]);

  const applyFocus = (f: SubjectFocus) => {
    if (f.tab === 'access') {
      setDetailTab('access');
    } else if (f.tab === 'examples' && f.query) {
      setSeed({ question: f.question, query: f.query, nonce: f.nonce });
      setDetailTab('examples');
    } else {
      setTryInit({ question: f.question, nonce: f.nonce });
      setDetailTab('try');
    }
  };

  // Mở theo yêu cầu từ trang khác: chọn chủ đề; nếu chủ đề đổi thì chờ effect đổi chủ đề chạy xong mới mở tab.
  useEffect(() => {
    if (!focus || !subjects.length) return;
    const target = subjects.find((s) => s.name === focus.subject);
    if (!target?.id) {
      message.warning(`Không thấy chủ đề “${focus.subject}”.`);
      return;
    }
    setDraft(null);
    setQ('');
    if (target.id === selected) applyFocus(focus);
    else {
      pendingFocus.current = focus;
      setSelected(target.id);
    }
  }, [focus?.nonce, subjects.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Đổi chủ đề: về tab Tổng quan, nạp câu mẫu (cho dải tóm tắt + Tổng quan; tab Câu hỏi mẫu tự nạp lại khi sửa).
  useEffect(() => {
    setDetailTab('overview');
    setExamples(null);
    if (
      pendingFocus.current &&
      current?.name === pendingFocus.current.subject
    ) {
      applyFocus(pendingFocus.current);
      pendingFocus.current = null;
    }
    if (!current?.id) return;
    api<{ id: number; question: string }[]>(`${BASE}/${current.id}/examples`)
      .then((list) =>
        setExamples(list.map((e) => ({ id: e.id, question: e.question }))),
      )
      .catch(() => setExamples([]));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const strip = ({ members_effective, ...s }: Subject) => ({
    // eslint-disable-line @typescript-eslint/no-unused-vars
    ...s,
    members: s.members ?? null,
    default_filters: s.default_filters.map(({ table, filter }) => ({
      table,
      filter,
    })),
  });
  const dirty =
    !!draft &&
    JSON.stringify(strip(draft)) !==
      JSON.stringify(draft.id && current ? strip(current) : emptySubject());

  // Bảng đã khai chưa là bảng chính của chủ đề nào: chỉ tiêu của chúng không thuộc chủ đề, không có mặc định.
  const uncovered = useMemo(() => {
    const based = new Set(subjects.flatMap((s) => s.base_tables));
    return options.filter((t) => !based.has(t.name));
  }, [subjects, options]);

  const guard = (go: () => void) => {
    if (!dirty) return go();
    Modal.confirm({
      title: 'Bỏ thay đổi chưa lưu?',
      content: 'Chủ đề đang sửa có thay đổi chưa lưu.',
      okText: 'Bỏ thay đổi',
      cancelText: 'Ở lại',
      okButtonProps: { danger: true },
      onOk: go,
    });
  };

  const pick = (id?: number) =>
    guard(() => {
      setDraft(null);
      setSelected(id ?? null);
    });

  const startNew = () =>
    guard(() => {
      setDraft(emptySubject());
      setSelected(null);
    });

  const startEdit = () =>
    current && setDraft(JSON.parse(JSON.stringify(current)));

  const cancel = () => {
    setDraft(null);
    if (selected == null && shown.length) setSelected(shown[0].id ?? null);
  };

  const patch = (p: Partial<Subject>) =>
    setDraft((s) => (s ? { ...s, ...p } : s));

  const save = async () => {
    if (!draft) return;
    if (!draft.label.trim()) return message.error('Nhập tên chủ đề.');
    if (!NAME_PATTERN.test(draft.name))
      return message.error(
        'Tên mã chỉ gồm chữ thường không dấu, số, gạch dưới.',
      );
    if (!draft.base_tables.length)
      return message.error('Chọn ít nhất một bảng chính.');
    setSaving(true);
    try {
      const clean = strip(draft);
      const members = clean.members
        ? pruneMembers(clean.members, clean, byName, segments)
        : null;
      const body = JSON.stringify({
        ...clean,
        members,
        updated_by: editorName(),
      });
      const saved = draft.id
        ? await api<Subject>(`${BASE}/${draft.id}`, { method: 'PUT', body })
        : await api<Subject>(`${BASE}?domain=${domain}`, {
            method: 'POST',
            body,
          });
      message.success('Đã lưu chủ đề.');
      setDraft(null);
      await load();
      setSelected(saved.id ?? null);
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!current) return;
    try {
      await api(`${BASE}/${current.id}`, { method: 'DELETE' });
      message.success('Đã xoá chủ đề.');
      setSelected(null);
      await load();
    } catch (e) {
      message.error(e.message);
    }
  };

  // Bảng chính của chủ đề khác thì không chọn được nữa (mỗi chỉ tiêu ra đúng một chủ đề).
  const takenBase = useMemo(() => {
    const out: Record<string, string> = {};
    subjects.forEach((s) => {
      if (s.id !== draft?.id) s.base_tables.forEach((t) => (out[t] = s.label));
    });
    return out;
  }, [subjects, draft?.id]);

  const filterDef = (f: DefaultRef) =>
    byName[f.table]?.filters.find((x) => x.name === f.filter);
  const colOf = (table: string, column: string) =>
    (cols[table] || []).find((c) => c.column_name === column);

  const metricsOf = (s: Subject) =>
    s.base_tables.flatMap((t) =>
      (byName[t]?.metrics || []).map((m) => ({ ...m, table: t })),
    );

  const renderTree = (s: Subject) => {
    if (!s.base_tables.length)
      return (
        <span style={{ color: K.faint, fontSize: 13.5 }}>
          Chọn bảng chính để xem cây nối.
        </span>
      );
    const { rows, unreachable } = joinTree(s, edges);
    return (
      <>
        <Tree role="list" aria-label="Cây nối bảng">
          {rows.map((n) => {
            const base = n.depth === 0;
            const e = n.via;
            return (
              <div
                role="listitem"
                key={n.table}
                className={`node${base ? ' base' : ''}`}
              >
                <span
                  className="name"
                  style={{ paddingLeft: Math.max(0, n.depth - 1) * 22 }}
                >
                  {!base && <span className="elbow" aria-hidden />}
                  <span className="ti" aria-hidden>
                    <TableOutlined />
                  </span>
                  <span className="txt">
                    <a
                      className="vi"
                      href={`/semantic-layer?domain=${domain}&table=${n.table}`}
                      title={`${labelOf(n.table)} — mở bảng ${n.table}`}
                    >
                      {labelOf(n.table)}
                    </a>
                    <span className="code">{n.table}</span>
                  </span>
                </span>
                {base ? (
                  <span className="pill">
                    Bảng chính · {(byName[n.table]?.metrics || []).length} chỉ
                    tiêu
                  </span>
                ) : e ? (
                  <Tooltip
                    title={
                      n.fanout
                        ? 'Một dòng ở bảng trên ứng với nhiều dòng ở bảng này — đếm qua bảng này dễ bị nhân dòng.'
                        : 'Mỗi dòng ở bảng trên ứng với đúng một dòng ở bảng này.'
                    }
                  >
                    <span className={`rel${n.fanout ? ' fan' : ''}`}>
                      {n.fanout ? 'một → nhiều' : 'nhiều → một'}
                      <span className="on">
                        {e.from_table}.{e.from_column} = {e.to_table}.
                        {e.to_column}
                      </span>
                    </span>
                  </Tooltip>
                ) : null}
              </div>
            );
          })}
        </Tree>
        {unreachable.length > 0 && (
          <Callout style={{ marginTop: 12 }}>
            <WarningOutlined />
            <span>
              Chưa nối được tới {unreachable.map(labelOf).join(', ')} — chưa có
              quan hệ đã duyệt từ bảng chính. Duyệt ở tab Quan hệ của trang
              Semantic Layer, không thì hệ thống không dùng được bảng này trong
              chủ đề.
            </span>
          </Callout>
        )}
      </>
    );
  };

  const renderDefault = (f: DefaultRef) => {
    const def = filterDef(f);
    if (f.missing || !def)
      return (
        <Callout $tone="red" key={`${f.table}${f.filter}`}>
          <WarningOutlined />
          <span>
            Điều kiện lọc {f.table}.{f.filter} đã bị xoá ở trang Semantic Layer
            — mặc định này không còn tác dụng.
          </span>
        </Callout>
      );
    const conds =
      def.mode === 'builder' ? def.conditions.filter((c) => c.column) : [];
    return (
      <div key={`${f.table}${f.filter}`} style={{ display: 'grid', gap: 4 }}>
        <Sentence>
          {conds.length ? (
            conds.map((c, i) => {
              const col = colOf(f.table, c.column);
              return (
                <div className="cond" key={i}>
                  {i > 0 && <span className="join">VÀ</span>}
                  <span className="field" title={`${f.table}.${c.column}`}>
                    <TypeIcon
                      dataType={col?.data_type}
                      role={col?.semantic_role}
                    />
                    {col?.display_name || c.column}
                  </span>
                  <span className="op">{opLabel(c.op)}</span>
                  {!NO_VALUE_OPS.has(c.op) &&
                    c.values.map((v) => (
                      <span className="val" key={String(v)}>
                        {String(v)}
                      </span>
                    ))}
                </div>
              );
            })
          ) : (
            <code className="raw">{def.expr}</code>
          )}
        </Sentence>
        <span style={{ fontSize: 12.5, color: K.muted }}>
          <FilterOutlined /> {def.description || def.name} · {labelOf(f.table)}
        </span>
      </div>
    );
  };

  const defaultColumns = (s: Subject) =>
    Array.from(
      new Set(
        s.default_filters.flatMap((f) =>
          (filterDef(f)?.conditions || []).map(
            (c) => colOf(f.table, c.column)?.display_name || c.column,
          ),
        ),
      ),
    );

  const pane = (
    <Pane aria-label="Danh sách chủ đề">
      <div className="top">
        <div style={{ display: 'flex', gap: 8 }}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: K.faint }} />}
            placeholder="Tìm chủ đề hoặc bảng"
            aria-label="Tìm chủ đề"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Btn
            $kind="primary"
            onClick={startNew}
            aria-label="Thêm chủ đề"
            title="Thêm chủ đề"
            style={{ padding: '0 10px' }}
          >
            <PlusOutlined />
          </Btn>
        </div>
      </div>
      <div className="list">
        {loading && !subjects.length ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : error ? (
          <div className="empty">{error}</div>
        ) : (
          <>
            {draft && !draft.id && (
              <button type="button" className="item" aria-current>
                <span className="ic">
                  <PlusOutlined />
                </span>
                <span className="body">
                  <span className={`t${draft.label ? '' : ' new'}`}>
                    {draft.label || 'Chủ đề mới'}
                  </span>
                  <span className="s">Chưa lưu</span>
                </span>
                <span />
              </button>
            )}
            {!shown.length && !(draft && !draft.id) && (
              <div className="empty">
                {q ? `Không có chủ đề nào khớp “${q}”.` : 'Chưa có chủ đề nào.'}
              </div>
            )}
            {shown.map((s) => (
              <button
                type="button"
                key={s.id}
                className="item"
                aria-current={!(draft && !draft.id) && s.id === selected}
                onClick={() => pick(s.id)}
              >
                <span className="ic">
                  <AppstoreOutlined />
                </span>
                <span className="body">
                  <span className="t">{s.label}</span>
                  <span className="s">
                    {s.base_tables.map(labelOf).join(', ')}
                    {s.tables.length ? ` + ${s.tables.length} bảng đi kèm` : ''}
                  </span>
                </span>
                <span
                  className="side"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  {s.default_filters.length > 0 && (
                    <Tooltip title="Có điều kiện mặc định">
                      <FilterOutlined style={{ color: K.blue }} />
                    </Tooltip>
                  )}
                  {s.weight && (
                    <Tooltip
                      title={`AI đọc ${s.weight.dimensions} trường — ${LEVEL[s.weight.level].word.toLowerCase()}${s.members ? '' : ' · tự gợi ý, chưa duyệt'}`}
                    >
                      <WeightDot
                        $level={s.weight.level}
                        aria-label={`Độ nặng: ${LEVEL[s.weight.level].word}`}
                      />
                    </Tooltip>
                  )}
                </span>
              </button>
            ))}
          </>
        )}
      </div>
      <div className="foot">
        {!options.length ? (
          'Mỗi bảng chính thuộc đúng một chủ đề.'
        ) : uncovered.length ? (
          <Tooltip title={uncovered.map((t) => t.label).join(', ')}>
            <span style={{ color: K.warn }}>
              <WarningOutlined /> {uncovered.length}/{options.length} bảng đã
              khai chưa thuộc chủ đề nào
            </span>
          </Tooltip>
        ) : (
          <span>
            <span
              aria-hidden
              style={{
                display: 'inline-block',
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: '#12b76a',
                marginRight: 8,
              }}
            />
            Cả {options.length} bảng đã khai đều thuộc một chủ đề
          </span>
        )}
      </div>
    </Pane>
  );

  const membersOf = (s: Subject) =>
    s.members_effective || { dimensions: [], measures: [], segments: [] };
  const defaultLabels = (s: Subject) =>
    s.default_filters.map((f) => filterDef(f)?.description || f.filter);

  // Sửa hướng dẫn từ tab Tổng quan: mở chế độ sửa và cuộn tới ô hướng dẫn.
  const editGuide = () => {
    startEdit();
    setTimeout(
      () =>
        document
          .getElementById('sae-guide-sec')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      80,
    );
  };

  // Sửa thành phần từ tab xem: mở chế độ sửa và cuộn tới đúng mục.
  const editMembers = () => {
    startEdit();
    setTimeout(
      () =>
        document
          .getElementById('sae-members')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      80,
    );
  };

  const summary = (s: Subject) => {
    const m = membersOf(s);
    const defs = defaultLabels(s);
    const n = examples?.length;
    const bases = s.base_tables.map(labelOf).join(', ');
    return (
      <Summary role="group" aria-label="Tóm tắt chủ đề">
        <button type="button" onClick={() => setDetailTab('overview')}>
          <span className="k">Bảng chính</span>
          <span className="v text" title={bases}>
            {bases}
          </span>
          <span className="s">
            {s.tables.length
              ? `+ ${s.tables.length} bảng đi kèm`
              : 'không nối bảng nào'}
          </span>
        </button>
        <button type="button" onClick={() => setDetailTab('members')}>
          <span className="k">Chỉ tiêu</span>
          <span className="v">{m.measures.length}</span>
          <span className="s">AI được chọn để tính</span>
        </button>
        <button type="button" onClick={() => setDetailTab('members')}>
          <span className="k">Trường cho AI</span>
          <span className="v">{m.dimensions.length}</span>
          <WeightMeter n={m.dimensions.length} bare />
          <span
            className="s"
            style={{
              color:
                levelOf(m.dimensions.length) === 'good' && s.members
                  ? undefined
                  : LEVEL[
                      levelOf(m.dimensions.length) === 'good'
                        ? 'heavy'
                        : levelOf(m.dimensions.length)
                    ].fg,
            }}
          >
            {LEVEL[levelOf(m.dimensions.length)].word}
            {s.members ? '' : ' · chưa duyệt'}
          </span>
        </button>
        <button type="button" onClick={() => setDetailTab('examples')}>
          <span className="k">Câu hỏi mẫu</span>
          <span className="v">{n ?? '…'}</span>
          <span className={`s${n === 0 ? ' warn' : ''}`}>
            {n === 0 ? 'chưa có — nên thêm' : 'đã duyệt'}
          </span>
        </button>
        <button type="button" onClick={() => setDetailTab('defaults')}>
          <span className="k">Mặc định</span>
          <span className="v text" title={defs.join(', ')}>
            {defs.length ? defs.join(', ') : 'Không có'}
          </span>
          <span className="s">
            {defs.length ? 'tự bỏ khi câu hỏi nói khác' : 'tính trên mọi dòng'}
          </span>
        </button>
      </Summary>
    );
  };

  const tabs = (s: Subject) => {
    const m = membersOf(s);
    const items: [DetailTab, string, number | null][] = [
      ['overview', 'Tổng quan', null],
      [
        'members',
        'Thành phần cho AI',
        m.dimensions.length + m.measures.length + m.segments.length,
      ],
      ['examples', 'Câu hỏi mẫu', examples?.length ?? null],
      ['try', 'Hỏi thử', null],
      ['defaults', 'Điều kiện mặc định', s.default_filters.length || null],
      ['access', 'Quyền truy cập', (s.access_policy || []).length || null],
    ];
    return (
      <Tabs role="tablist" aria-label="Nội dung chủ đề">
        {items.map(([k, label, n]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={detailTab === k}
            onClick={() => setDetailTab(k)}
          >
            {label}
            {n !== null && <span className="n">{n}</span>}
          </button>
        ))}
      </Tabs>
    );
  };

  const defaultsSection = (s: Subject) => {
    const releaseCols = defaultColumns(s);
    const metricLabel = (name: string) =>
      metricsOf(s).find((m) => m.name === name)?.label || name;
    return (
      <Section aria-labelledby="sa-default">
        <header>
          <h3 id="sa-default">Điều kiện mặc định</h3>
          <p>
            Tự áp khi câu hỏi không nói gì khác — như bộ lọc luôn bật của một
            explore trong Looker.
          </p>
        </header>
        <Item>
          <div className="k">Luôn lọc</div>
          <div className="v">
            {s.default_filters.length ? (
              <div style={{ display: 'grid', gap: 12 }}>
                {s.default_filters.map(renderDefault)}
              </div>
            ) : (
              <span className="none">
                Không có — câu hỏi tính trên mọi dòng.
              </span>
            )}
          </div>
        </Item>
        {s.default_filters.length > 0 && (
          <Item>
            <div className="k">Tự bỏ khi</div>
            <div className="v">
              <Steps>
                <li>
                  <span>
                    Câu hỏi đã nói tới{' '}
                    {releaseCols.length ? (
                      <b>{releaseCols.join(', ')}</b>
                    ) : (
                      'cột của điều kiện'
                    )}
                    <span className="sub muted">
                      ví dụ lọc “đã thôi học” hay chia nhóm “theo trạng thái”.
                    </span>
                  </span>
                </li>
                <li>
                  <span>
                    Câu hỏi có từ
                    <span className="sub">
                      {s.release_words.length ? (
                        <Chips>
                          {s.release_words.map((w) => (
                            <Chip key={w}>{w}</Chip>
                          ))}
                        </Chips>
                      ) : (
                        <span className="muted">Chưa khai từ nào.</span>
                      )}
                    </span>
                  </span>
                </li>
                <li>
                  <span>
                    Tính một trong các chỉ tiêu
                    <span className="sub">
                      {s.exempt_metrics.length ? (
                        <Chips>
                          {s.exempt_metrics.map((m) => (
                            <Chip key={m} $tone="orange" title={m}>
                              {metricLabel(m)}
                            </Chip>
                          ))}
                        </Chips>
                      ) : (
                        <span className="muted">
                          Không có chỉ tiêu nào được miễn.
                        </span>
                      )}
                    </span>
                  </span>
                </li>
                <li>
                  <span>
                    Tra một đối tượng cụ thể
                    <span className="sub muted">
                      ví dụ hỏi theo mã sinh viên — người đã thôi học vẫn tra
                      được.
                    </span>
                  </span>
                </li>
              </Steps>
            </div>
          </Item>
        )}
      </Section>
    );
  };

  // Lưu riêng phần quyền: gửi lại đúng chủ đề đang có + chính sách mới (máy chủ kiểm chính sách khi lưu)
  const saveAccess = async (policies: Policy[]) => {
    if (!current?.id) return;
    const clean = strip(current);
    const members = clean.members
      ? pruneMembers(clean.members, clean, byName, segments)
      : null;
    await api<Subject>(`${BASE}/${current.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        ...clean,
        members,
        access_policy: policies,
        updated_by: editorName(),
      }),
    });
    message.success('Đã lưu quyền truy cập.');
    await load();
  };

  const readSheet = (s: Subject) => {
    if (detailTab === 'access')
      return (
        <Sheet>
          <AccessPolicyTab
            domain={domain}
            subject={s}
            tables={options}
            edges={edges}
            onSave={saveAccess}
          />
        </Sheet>
      );
    if (detailTab === 'members')
      return (
        <Sheet>
          <Section aria-labelledby="sa-members">
            <header>
              <h3 id="sa-members">Thành phần cho AI</h3>
              <p>
                Như view của Cube: khi trả lời câu hỏi theo chủ đề này, AI chỉ
                được chọn trong danh sách dưới — thấy đúng tên ở cột “AI thấy”,
                không tự ghi tên bảng, cột hay phép nối.
              </p>
            </header>
            <MembersBrowse
              s={s}
              byName={byName}
              segments={segments}
              weight={s.weight}
              onEdit={editMembers}
              diagram={joinTree(s, edges).rows}
            />
          </Section>
        </Sheet>
      );
    if (detailTab === 'examples' && s.id)
      return (
        <Sheet>
          <Section aria-labelledby="sa-examples">
            <header>
              <h3 id="sa-examples">Câu hỏi mẫu</h3>
              <p>
                Câu hỏi đã duyệt kèm phiếu đúng. Câu trùng thì chatbot dùng
                thẳng phiếu này; câu khác thì AI được xem các câu mẫu gần nhất
                để lập phiếu theo.
              </p>
            </header>
            <ViewExamples
              subjectId={s.id}
              members={s.members_effective}
              byName={byName}
              segments={segments}
              onItems={setExamples}
              seed={seed}
              onSeedDone={() => setSeed(null)}
            />
          </Section>
        </Sheet>
      );
    if (detailTab === 'try' && s.id)
      return (
        <Sheet>
          <Section aria-labelledby="sa-try">
            <header>
              <h3 id="sa-try">Hỏi thử</h3>
              <p>
                Kiểm chatbot hiểu đúng chưa sau khi sửa mô tả, cách gọi hay
                thành phần. Sai chỗ nào thì sửa ở đó, hoặc lưu thành câu mẫu rồi
                sửa phiếu.
              </p>
            </header>
            <SubjectTry
              subjectId={s.id}
              byName={byName}
              segments={segments}
              examples={examples}
              initial={tryInit}
              onSaveExample={(question, query, preview) => {
                setSeed({ question, query, preview, nonce: Date.now() });
                setDetailTab('examples');
              }}
            />
          </Section>
        </Sheet>
      );
    if (detailTab === 'defaults') return <Sheet>{defaultsSection(s)}</Sheet>;
    const releaseCols = defaultColumns(s);
    return (
      <Overview>
        <div className="card guide">
          <h4>
            Hướng dẫn cho AI
            <button type="button" className="link" onClick={editGuide}>
              {s.instructions ? 'Sửa' : 'Thêm hướng dẫn'} <RightOutlined />
            </button>
          </h4>
          {s.instructions ? (
            <div className="guide-text">{s.instructions}</div>
          ) : (
            <span className="muted">
              Chưa có. Ghi vài quy ước nghiệp vụ (cách hiểu “khoá”, trạng thái
              mặc định, dữ liệu chỉ có ở một phần…) — AI đọc mỗi khi lập phiếu
              cho chủ đề này.
            </span>
          )}
        </div>
        <div className="side">
          <div className="card">
            <h4>
              Điều kiện mặc định
              <button
                type="button"
                className="link"
                onClick={() => setDetailTab('defaults')}
              >
                Chi tiết <RightOutlined />
              </button>
            </h4>
            {s.default_filters.length ? (
              <div style={{ display: 'grid', gap: 10 }}>
                {s.default_filters.map(renderDefault)}
              </div>
            ) : (
              <span className="muted">
                Không có — câu hỏi tính trên mọi dòng.
              </span>
            )}
            {s.default_filters.length > 0 && (
              <div className="note">
                Tự bỏ khi câu hỏi đã nói tới{' '}
                {releaseCols.length
                  ? releaseCols.join(', ')
                  : 'cột của điều kiện'}
                {s.release_words.length
                  ? `, hoặc có từ “${s.release_words.slice(0, 3).join('”, “')}”${s.release_words.length > 3 ? ` và ${s.release_words.length - 3} từ khác` : ''}`
                  : ''}
                .
              </div>
            )}
          </div>
          <div className="card">
            <h4>
              Câu hỏi mẫu
              <button
                type="button"
                className="link"
                onClick={() => setDetailTab('examples')}
              >
                {examples?.length ? 'Xem tất cả' : 'Thêm câu mẫu'}{' '}
                <RightOutlined />
              </button>
            </h4>
            {examples === null ? (
              <Spin size="small" />
            ) : examples.length ? (
              <ul className="qs">
                {examples.slice(0, 4).map((e) => (
                  <li key={e.id}>{e.question}</li>
                ))}
              </ul>
            ) : (
              <span className="muted">
                Chưa có câu mẫu. Câu mẫu đã duyệt giúp chatbot lập phiếu đúng
                cách cho những câu hay hỏi.
              </span>
            )}
          </div>
        </div>
        <Sheet>
          <Section aria-labelledby="sa-tables">
            <header>
              <h3 id="sa-tables">Bảng trong chủ đề</h3>
              <p>
                Chỉ tiêu tính trên bảng chính; bảng đi kèm được nối vào khi câu
                hỏi lọc hay chia nhóm theo nó.
              </p>
            </header>
            {renderTree(s)}
          </Section>
        </Sheet>
      </Overview>
    );
  };

  const editSheet = (s: Subject) => {
    const inSubject = [...s.base_tables, ...s.tables];
    const filterOptions = inSubject.flatMap((t) =>
      (byName[t]?.filters || []).map((f) => ({
        value: `${t}${SEP}${f.name}`,
        disabled: !f.usable,
        label: f.usable
          ? `${f.description || f.name} · ${labelOf(t)}`
          : `${f.description || f.name} · ${labelOf(t)} — không dùng làm mặc định được (tự viết hoặc phép so khác = / IN)`,
      })),
    );
    const metricOptions = metricsOf(s).map((m) => ({
      value: m.name,
      label: `${m.label} · ${m.name}`,
    }));
    return (
      <Sheet>
        <Section aria-labelledby="sae-name">
          <header>
            <h3 id="sae-name">Tên và mô tả</h3>
          </header>
          <Twin>
            <Field>
              <span>Tên chủ đề</span>
              <Input
                autoFocus
                placeholder="ví dụ: Hồ sơ sinh viên"
                value={s.label}
                onChange={(e) => patch({ label: e.target.value })}
              />
            </Field>
            <Field>
              <span>Tên mã</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Input
                  status={
                    s.name && !NAME_PATTERN.test(s.name) ? 'error' : undefined
                  }
                  placeholder="ví dụ: ho_so_sinh_vien"
                  style={{ fontFamily: K.mono }}
                  value={s.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
                <Btn
                  type="button"
                  onClick={() => patch({ name: toSlug(s.label) })}
                  disabled={!s.label}
                >
                  Tạo từ tên
                </Btn>
              </div>
            </Field>
          </Twin>
          <Field style={{ marginTop: 14 }}>
            <span>Mô tả (tuỳ chọn)</span>
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 5 }}
              placeholder="ví dụ: Thông tin cá nhân, ngành, khoá, trạng thái học của sinh viên."
              value={s.description || ''}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </Field>
        </Section>

        <Section aria-labelledby="sae-guide" id="sae-guide-sec">
          <header>
            <h3 id="sae-guide">Hướng dẫn cho AI</h3>
            <p>
              Vài dòng quy ước nghiệp vụ của chủ đề, viết bằng nghĩa theo tên
              trường / chỉ tiêu. AI luôn đọc khi lập phiếu cho chủ đề này — như
              hướng dẫn cho agent của Looker. Nghĩa của riêng một trường thì ghi
              ở mô tả trường (trang Semantic Layer).
            </p>
          </header>
          <Field>
            <Input.TextArea
              autoSize={{ minRows: 4, maxRows: 14 }}
              maxLength={4000}
              showCount
              placeholder={
                '- “Khoá” (D20, K20, khoá 2020) là Năm khoá của khoá - ngành.\n- Hỏi số sinh viên mà không nói trạng thái thì hiểu là đang học.\n- Điểm đầu vào chỉ có ở khoá 2022–2024 — nói rõ khi trả lời.'
              }
              value={s.instructions || ''}
              onChange={(e) => patch({ instructions: e.target.value })}
            />
            <small>
              Giữ ngắn (khoảng 5–15 dòng) — AI đọc đoạn này ở mọi câu hỏi của
              chủ đề. Sửa xong thử ngay ở tab “Hỏi thử”.
            </small>
          </Field>
        </Section>

        <Section aria-labelledby="sae-tables">
          <header>
            <h3 id="sae-tables">Bảng trong chủ đề</h3>
          </header>
          <Field>
            <span>Bảng chính</span>
            <Select
              mode="multiple"
              optionFilterProp="label"
              placeholder="bảng chứa chỉ tiêu của chủ đề"
              value={s.base_tables}
              options={options.map((t) => ({
                value: t.name,
                label: takenBase[t.name]
                  ? `${t.label} · ${t.name} — đã thuộc “${takenBase[t.name]}”`
                  : `${t.label} · ${t.name}`,
                disabled: !!takenBase[t.name],
              }))}
              onChange={(v: string[]) =>
                patch({
                  base_tables: v,
                  tables: s.tables.filter((t) => !v.includes(t)),
                  exempt_metrics: s.exempt_metrics.filter((m) =>
                    v.some((t) => byName[t]?.metrics.some((x) => x.name === m)),
                  ),
                })
              }
            />
            <small>
              Chỉ tiêu của bảng chính thuộc chủ đề này. Mỗi bảng chỉ là bảng
              chính của một chủ đề.
            </small>
          </Field>
          <Field style={{ marginTop: 14 }}>
            <span>Bảng đi kèm</span>
            <Select
              mode="multiple"
              optionFilterProp="label"
              placeholder="bảng hay nối cùng: ngành, khoá, lớp…"
              value={s.tables}
              options={options
                .filter((t) => !s.base_tables.includes(t.name))
                .map((t) => ({
                  value: t.name,
                  label: `${t.label} · ${t.name}`,
                }))}
              onChange={(v: string[]) => patch({ tables: v })}
            />
            <small>
              Câu tính chỉ tiêu mà AI chọn thêm bảng ngoài danh sách này, lại
              không lọc hay chia nhóm theo nó, thì bị bỏ.
            </small>
          </Field>
          <div style={{ marginTop: 16 }}>{renderTree(s)}</div>
        </Section>

        <Section aria-labelledby="sae-members">
          <header>
            <h3 id="sae-members">Thành phần cho AI</h3>
            <p>
              AI chỉ được chọn trong các thành phần này khi trả lời câu hỏi
              thuộc chủ đề.
            </p>
          </header>
          <MembersEdit
            s={s}
            domain={domain}
            byName={byName}
            segments={segments}
            onChange={(m) => patch({ members: m })}
            diagram={joinTree(s, edges).rows}
          />
        </Section>

        <Section aria-labelledby="sae-default">
          <header>
            <h3 id="sae-default">Điều kiện mặc định</h3>
            <p>
              Tự áp khi câu hỏi không nói gì về cột của điều kiện; tự bỏ khi câu
              hỏi đã lọc / chia nhóm theo cột đó.
            </p>
          </header>
          <Field>
            <span>Luôn lọc</span>
            <Select
              mode="multiple"
              optionFilterProp="label"
              placeholder="chọn điều kiện lọc đã khai ở trang Semantic Layer"
              value={s.default_filters.map(
                (f) => `${f.table}${SEP}${f.filter}`,
              )}
              options={filterOptions}
              onChange={(v: string[]) =>
                patch({
                  default_filters: v.map((x) => {
                    const [table, filter] = x.split(SEP);
                    return { table, filter };
                  }),
                })
              }
            />
          </Field>
          {s.default_filters.length > 0 && (
            <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
              {s.default_filters.map(renderDefault)}
            </div>
          )}
          <Twin style={{ marginTop: 14 }}>
            <Field>
              <span>Bỏ mặc định khi câu hỏi có (gõ rồi Enter)</span>
              <Select
                mode="tags"
                open={false}
                tokenSeparators={[',']}
                value={s.release_words}
                onChange={(v: string[]) => patch({ release_words: v })}
              />
            </Field>
            <Field>
              <span>Chỉ tiêu không áp mặc định</span>
              <Select
                mode="multiple"
                showSearch
                optionFilterProp="label"
                placeholder="ví dụ: tổng số sinh viên mọi trạng thái"
                value={s.exempt_metrics}
                options={metricOptions}
                onChange={(v: string[]) => patch({ exempt_metrics: v })}
              />
            </Field>
          </Twin>
        </Section>
        <SaveBar>
          <span className="note">
            {dirty ? 'Có thay đổi chưa lưu' : 'Chưa có thay đổi'}
          </span>
          <Btn onClick={cancel}>Huỷ</Btn>
          <Btn $kind="primary" onClick={save} disabled={saving || !dirty}>
            {saving ? 'Đang lưu…' : s.id ? 'Lưu thay đổi' : 'Thêm chủ đề'}
          </Btn>
        </SaveBar>
      </Sheet>
    );
  };

  let detail: React.ReactNode;
  if (!view) {
    detail = (
      <Blank>
        <div>
          <h3>{loading ? 'Đang tải…' : 'Chưa có chủ đề'}</h3>
          {!loading &&
            'Gom các bảng hay hỏi cùng nhau và khai điều kiện mặc định một lần cho cả nhóm.'}
        </div>
      </Blank>
    );
  } else {
    detail = (
      <>
        <DetailHead>
          <div className="grow">
            <div className="kb-detail__title">
              {draft
                ? draft.id
                  ? draft.label || 'Sửa chủ đề'
                  : 'Thêm chủ đề'
                : view.label}
              {!draft && <span className="kb-detail__code">{view.name}</span>}
            </div>
            {!draft && view.description && (
              <div className="kb-detail__meta" style={{ color: K.ink2 }}>
                {view.description}
              </div>
            )}
            <div className="kb-detail__meta" style={{ fontSize: 13 }}>
              {draft
                ? 'Mỗi chỉ tiêu thuộc đúng một chủ đề, theo bảng chính chứa nó.'
                : `Cập nhật ${formatTime(view.updated_at)}${view.updated_by ? ` bởi ${view.updated_by}` : ''}`}
            </div>
          </div>
          {!draft && (
            <div className="actions">
              <Btn onClick={startEdit}>
                <EditOutlined /> Sửa
              </Btn>
              <Popconfirm
                title={`Xoá chủ đề “${view.label}”?`}
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={remove}
              >
                <Btn $kind="danger" aria-label="Xoá chủ đề">
                  <DeleteOutlined /> Xoá
                </Btn>
              </Popconfirm>
            </div>
          )}
        </DetailHead>
        {draft ? (
          editSheet(draft)
        ) : (
          <>
            {summary(view)}
            {tabs(view)}
            {readSheet(view)}
          </>
        )}
      </>
    );
  }

  return (
    <Split>
      {pane}
      <div style={{ minWidth: 0 }}>{detail}</div>
    </Split>
  );
}
