// Khám phá dữ liệu (kiểu Explore của Looker): API /api/v1/dictionary/{domain}/explore — semantic/explore.py.
export const ROW_COUNT = '__rows__';

export type Grain = 'day' | 'week' | 'month' | 'quarter' | 'year';
export const GRAINS: { value: Grain; label: string }[] = [
  { value: 'day', label: 'Ngày' },
  { value: 'week', label: 'Tuần' },
  { value: 'month', label: 'Tháng' },
  { value: 'quarter', label: 'Quý' },
  { value: 'year', label: 'Năm' },
];

export interface FieldColumn {
  name: string;
  label: string;
  data_type: string | null;
  role: string | null;
  description: string | null;
  pii: boolean;
  time: boolean;
}

export interface FieldTable {
  name: string;
  label: string;
  depth: number;
  base?: boolean; // theo chủ đề: bảng chính (có chỉ tiêu)
  via: { parent: string; parent_column: string; column: string } | null;
  columns: FieldColumn[];
  filters: { name: string; label: string; expr: string }[];
}

export interface FieldMetric {
  name: string;
  label: string;
  description: string;
  agg: string;
  default_filters: string[];
  table?: string; // theo chủ đề: bảng gốc của chỉ tiêu
}

export interface Fields {
  root: string | null;
  view?: string; // chọn theo chủ đề (view của Cube / explore của Looker)
  label: string;
  tables: FieldTable[];
  metrics: FieldMetric[];
  reach?: Record<string, string[]>; // bảng → các bảng gốc chỉ tiêu nối được tới nó (nhiều → một)
  subject: { label: string; defaults: string[]; exempt: string[] } | null;
}

export interface Dim {
  table: string;
  column: string;
  grain?: Grain | null;
}

export interface Flt {
  table: string;
  column: string;
  op: string;
  values: string[];
}

export interface Seg {
  table: string;
  filter: string;
}

export interface ExploreView {
  name: string;
  label: string;
  description: string | null;
  base_tables: string[];
  dimensions: number;
  measures: number;
}

export interface Query {
  root: string;
  view?: string | null;
  dimensions: Dim[];
  metrics: string[];
  filters: Flt[];
  segments: Seg[];
  sort?: { key: string; dir: 'asc' | 'desc' } | null;
  limit: number;
  apply_defaults: boolean;
  pivot?: string | null; // dimKey của cột phân nhóm xoay thành cột (pivot của Looker) — chỉ đổi cách hiện, không đổi truy vấn
  // Phép tính trên bảng (table calculation của Looker), tính trên các dòng đang hiện: % trên tổng / chênh lệch so với
  // dòng trên. Chỉ đổi cách hiện.
  calcs?: TableCalc[];
  totals?: boolean; // thêm dòng Tổng (DB tính lại không chia nhóm)
}

export type CalcType = 'pct' | 'delta';
export interface TableCalc {
  type: CalcType;
  metric: string;
}
export const CALC_LABEL: Record<CalcType, string> = {
  pct: '% trên tổng',
  delta: 'Chênh lệch so với dòng trên',
};

export interface ResultColumn {
  key: string;
  label: string;
  kind: 'dimension' | 'measure';
  table?: string;
  table_label?: string;
  column?: string;
  grain?: Grain | null;
  metric?: string;
  pii?: boolean;
  numeric?: boolean;
  data_type?: string | null;
  always?: string[];
  subject_always?: string[];
}

export interface Result {
  columns: ResultColumn[];
  rows: (string | number | boolean | null)[][];
  sql: string[];
  subject: {
    label: string | null;
    has_defaults: boolean;
    enabled: boolean;
    applied: string[];
    notes: string[];
    states: {
      label: string;
      state: 'applied' | 'own' | 'exempt' | 'talked' | 'off';
    }[];
  };
  truncated: boolean;
  limit: number;
  sort: { key: string; dir: 'asc' | 'desc' };
  elapsed_ms: number;
  totals?: Record<string, number | string | null>; // dòng Tổng theo khoá cột đo lường (m:<tên>)
}

export interface GraphNode {
  name: string;
  label: string;
  subject: string | null;
  metrics: { name: string; label: string }[];
}

export const FILTER_OPS: {
  value: string;
  label: string;
  multi?: boolean;
  none?: boolean;
  text?: boolean;
}[] = [
  { value: '=', label: 'là' },
  { value: 'IN', label: 'là một trong', multi: true },
  { value: '!=', label: 'không là' },
  { value: 'NOT IN', label: 'không thuộc', multi: true },
  { value: 'CONTAINS', label: 'có chứa', multi: true, text: true },
  { value: 'NOT CONTAINS', label: 'không chứa', multi: true, text: true },
  { value: '>', label: 'lớn hơn' },
  { value: '>=', label: 'từ' },
  { value: '<', label: 'nhỏ hơn' },
  { value: '<=', label: 'đến' },
  { value: 'IS NULL', label: 'để trống', none: true },
  { value: 'IS NOT NULL', label: 'có giá trị', none: true },
];

export const dimKey = (d: Dim) =>
  `${d.table}.${d.column}${d.grain ? `:${d.grain}` : ''}`;

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || `Lỗi ${res.status}`);
  return body as T;
}

// Truy vấn ↔ URL (?root=&d=&m=&s=&f=&lim=&def=), để gửi link là người nhận thấy đúng truy vấn (như Looker).
export function toParams(q: Query, domain: string): Record<string, string> {
  const p: Record<string, string> = q.view
    ? { domain, v: q.view }
    : { domain, root: q.root };
  if (q.dimensions.length) p.d = q.dimensions.map(dimKey).join(',');
  if (q.metrics.length) p.m = q.metrics.join(',');
  if (q.segments.length)
    p.s = q.segments.map((s) => `${s.table}.${s.filter}`).join(',');
  if (q.filters.length)
    p.f = JSON.stringify(
      q.filters.map((f) => [f.table, f.column, f.op, f.values]),
    );
  if (q.sort) p.sort = `${q.sort.key}:${q.sort.dir}`;
  if (q.limit !== 100) p.lim = String(q.limit);
  if (!q.apply_defaults) p.def = '0';
  if (q.pivot) p.pv = q.pivot;
  if (q.calcs?.length)
    p.tc = q.calcs.map((c) => `${c.type}:${c.metric}`).join(',');
  if (q.totals) p.tot = '1';
  return p;
}

export function fromParams(
  p: Record<string, string | string[] | undefined>,
): Partial<Query> | null {
  const get = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');
  if (!get('root') && !get('v')) return null;
  const out: Partial<Query> = { root: get('root'), view: get('v') || null };
  out.dimensions = get('d')
    ? get('d')
        .split(',')
        .map((x) => {
          const [ref, grain] = x.split(':');
          const [table, column] = ref.split('.');
          return { table, column, grain: (grain as Grain) || null };
        })
        .filter((x) => x.table && x.column)
    : [];
  out.metrics = get('m') ? get('m').split(',').filter(Boolean) : [];
  out.segments = get('s')
    ? get('s')
        .split(',')
        .map((x) => {
          const [table, filter] = x.split('.');
          return { table, filter };
        })
        .filter((x) => x.table && x.filter)
    : [];
  try {
    out.filters = get('f')
      ? (JSON.parse(get('f')) as [string, string, string, string[]][]).map(
          ([table, column, op, values]) => ({
            table,
            column,
            op,
            values: (values || []).map(String),
          }),
        )
      : [];
  } catch {
    out.filters = [];
  }
  if (get('sort')) {
    const i = get('sort').lastIndexOf(':');
    out.sort = {
      key: get('sort').slice(0, i),
      dir: get('sort').slice(i + 1) === 'asc' ? 'asc' : 'desc',
    };
  }
  out.limit = Number(get('lim')) || 100;
  out.apply_defaults = get('def') !== '0';
  out.pivot = get('pv') || null;
  out.calcs = get('tc')
    ? get('tc')
        .split(',')
        .map((x) => {
          const [type, metric] = x.split(':');
          return { type: type as CalcType, metric };
        })
        .filter((c) => (c.type === 'pct' || c.type === 'delta') && c.metric)
    : [];
  out.totals = get('tot') === '1';
  return out;
}

// Danh sách các dòng tạo nên một con số (bấm vào ô đo lường) — API /explore/drill.
export interface DrillResult {
  metric: { name: string; label: string };
  columns: ResultColumn[];
  rows: (string | number | boolean | null)[][];
  truncated: boolean;
  limit: number;
  sql: string;
  query: { root: string; dimensions: Dim[]; filters: Flt[]; segments: Seg[] };
}

export const columnKey = (c: ResultColumn) =>
  dimKey({ table: c.table || '', column: c.column || '', grain: c.grain });

// Năm (khoá 2024, năm học 2025) không chèn dấu phân cách nghìn: "2.024" đọc như hai nghìn hai mươi tư.
export const isYear = (v: unknown, c?: { label?: string; column?: string }) =>
  typeof v === 'number' &&
  Number.isInteger(v) &&
  v >= 1900 &&
  v <= 2100 &&
  /năm|khoá|khóa|year|nam/i.test(`${c?.label || ''} ${c?.column || ''}`);

export const formatCell = (v: unknown, c?: ResultColumn) => {
  if (v === null || v === undefined) return '—';
  if (isYear(v, c)) return String(v);
  if (typeof v === 'number' && c?.numeric)
    return v.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  return String(v);
};
