// Gọi API data dictionary của backend Python. Đường /api/v1/* được next.config.js rewrite sang app:8388.

export type SemanticRole =
  | 'key'
  | 'measure'
  | 'dimension'
  | 'label'
  | 'time'
  | 'row_kind'
  | 'attribute';

export type Aggregation =
  | 'SUM'
  | 'AVG'
  | 'MIN'
  | 'MAX'
  | 'COUNT'
  | 'COUNT_DISTINCT';

export type Scalar = string | number | boolean;

export interface ColumnDict {
  column_name: string;
  display_name: string | null;
  data_type: string | null;
  nullable: boolean;
  default_value: string | null;
  is_pk: boolean;
  is_fk: boolean;
  is_unique: boolean;
  referenced_table: string | null;
  referenced_column: string | null;
  unit: string | null;
  format: string | null;
  business_term: string | null;
  temporal_kind: 'date' | 'timestamp' | null;
  semantic_role: SemanticRole | null;
  aggregations: Aggregation[];
  synonyms: string[];
  description: string | null;
  is_pii: boolean;
  is_enum: boolean;
  sample_values: (Scalar | null)[];
  value_aliases: Record<string, string[]>;
  vi_name_excel?: string | null;
}

export type Op =
  | '='
  | '!='
  | 'IN'
  | 'NOT IN'
  | '>'
  | '>='
  | '<'
  | '<='
  | 'IS NULL'
  | 'IS NOT NULL';

export interface Condition {
  column: string;
  op: Op;
  values: Scalar[];
}

export interface FilterDef {
  name: string;
  description: string;
  synonyms: string[];
  mode: 'builder' | 'raw';
  conditions: Condition[];
  expr?: string | null;
}

export type MetricAgg =
  | 'COUNT_ROWS'
  | 'COUNT'
  | 'COUNT_DISTINCT'
  | 'SUM'
  | 'AVG'
  | 'MIN'
  | 'MAX'
  | 'RAW'
  | 'DERIVED';

export interface MetricDef {
  name: string;
  label?: string | null;
  description: string;
  synonyms: string[];
  aggregation: MetricAgg;
  column?: string | null;
  raw_expr?: string | null;
  default_filters: string[];
  answer_note?: string | null;
  expr?: string | null;
}

export type Grain =
  | 'instant'
  | 'hour'
  | 'day'
  | 'week'
  | 'month'
  | 'quarter'
  | 'year';

export interface GrainDef {
  row_kind_value: string | null;
  label: string | null;
  grain: Grain;
}

export interface DatasetDict {
  domain: string;
  dataset_name: string;
  display_name: string | null;
  description: string | null;
  grain: string | null;
  synonyms: string[];
  business_group: string | null;
  layer: 'danh_muc' | 'nghiep_vu' | 'tong_hop' | 'ky_thuat' | null;
  dataset_type: 'base' | 'aggregate';
  create_column: string | null;
  time_column: string | null;
  row_kind_column: string | null;
  period_table?: string | null; // null = chính bảng này
  period_column?: string | null;
  period_kind?: 'year' | 'semester' | null;
  grains: GrainDef[];
  filters: FilterDef[];
  metrics: MetricDef[];
  columns: ColumnDict[];
  saved?: boolean;
  row_count?: number;
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface TableListItem {
  dataset_name: string;
  excel_desc: string;
  display_name: string | null;
  row_count: number;
  n_columns: number;
  saved: boolean;
}

export interface ColumnLite {
  column_name: string;
  display_name: string;
  data_type: string;
  is_key_candidate: boolean;
}

export interface ValueRow {
  value: Scalar | null;
  label: Scalar | null;
  count: number;
}

export interface ValuesOut {
  distinct: number;
  values: ValueRow[];
}

export interface GrainProfileRow {
  row_kind_value: Scalar | null;
  row_count: number;
  min_time: string | null;
  max_time: string | null;
  off_the_hour: number;
  off_midnight: number;
  suggested_grain: Grain | null;
}

export interface Verification {
  target_unique: boolean;
  target_rows: number;
  target_distinct: number;
  from_rows: number;
  orphans: number | null;
  orphan_ratio: number | null;
  orphan_samples: Scalar[];
  types_match: boolean;
  from_type: string;
  to_type: string;
  cardinality: string;
  error: string | null;
  passed: boolean;
}

export interface RelationshipItem {
  id: number | null;
  group: 'outgoing' | 'suggestion' | 'incoming';
  source: 'database' | 'dictionary' | 'naming';
  status: 'candidate' | 'approved' | 'revoked' | 'unverified';
  from_table: string;
  from_column: string;
  to_table: string;
  to_column: string;
  cardinality: string | null;
  verification: Verification | null;
  verified_at: string | null;
  approver: string | null;
  approved_at: string | null;
  revoker: string | null;
  revoked_at: string | null;
}

export interface RelationshipsOut {
  outgoing: RelationshipItem[];
  suggestions: RelationshipItem[];
  incoming: RelationshipItem[];
}

export const SEMANTIC_ROLES: { value: SemanticRole; label: string }[] = [
  { value: 'key', label: 'Khoá (nối bảng)' },
  { value: 'measure', label: 'Đo lường (tính toán)' },
  { value: 'dimension', label: 'Phân nhóm' },
  { value: 'label', label: 'Tên hiển thị' },
  { value: 'time', label: 'Thời gian' },
  { value: 'row_kind', label: 'Phân loại dòng' },
  { value: 'attribute', label: 'Thuộc tính' },
];

export const AGGREGATIONS: Aggregation[] = [
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COUNT',
  'COUNT_DISTINCT',
];

export const LAYERS = [
  { value: 'danh_muc', label: 'Danh mục' },
  { value: 'nghiep_vu', label: 'Nghiệp vụ' },
  { value: 'tong_hop', label: 'Tổng hợp / BI' },
  { value: 'ky_thuat', label: 'Kỹ thuật' },
];

export const OPS: { value: Op; label: string }[] = [
  { value: '=', label: 'là' },
  { value: '!=', label: 'không là' },
  { value: 'IN', label: 'là một trong' },
  { value: 'NOT IN', label: 'không thuộc' },
  { value: '>', label: 'lớn hơn' },
  { value: '>=', label: 'từ' },
  { value: '<', label: 'nhỏ hơn' },
  { value: '<=', label: 'đến' },
  { value: 'IS NULL', label: 'để trống' },
  { value: 'IS NOT NULL', label: 'có giá trị' },
];

export const METRIC_AGGS: { value: MetricAgg; label: string; needsColumn: boolean }[] = [
  { value: 'COUNT_ROWS', label: 'Đếm số dòng', needsColumn: false },
  { value: 'COUNT_DISTINCT', label: 'Đếm không trùng', needsColumn: true },
  { value: 'COUNT', label: 'Đếm giá trị có mặt', needsColumn: true },
  { value: 'SUM', label: 'Tổng', needsColumn: true },
  { value: 'AVG', label: 'Trung bình', needsColumn: true },
  { value: 'MIN', label: 'Nhỏ nhất', needsColumn: true },
  { value: 'MAX', label: 'Lớn nhất', needsColumn: true },
  { value: 'DERIVED', label: 'Dẫn xuất từ chỉ tiêu khác', needsColumn: false },
  { value: 'RAW', label: 'Tự viết công thức (kỹ thuật)', needsColumn: false },
];

export const GRAINS: { value: Grain; label: string }[] = [
  { value: 'instant', label: 'Từng thời điểm (instant)' },
  { value: 'hour', label: 'Giờ (hour)' },
  { value: 'day', label: 'Ngày (day)' },
  { value: 'week', label: 'Tuần (week)' },
  { value: 'month', label: 'Tháng (month)' },
  { value: 'quarter', label: 'Quý (quarter)' },
  { value: 'year', label: 'Năm (year)' },
];

export const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

// "Sinh viên đang học" → "sinh_vien_dang_hoc": tên mã gợi ý từ chữ tiếng Việt.
export function toSlug(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 64);
}

export function columnLabel(c: { column_name: string; display_name?: string | null }) {
  return `${c.display_name || c.column_name} · ${c.column_name}`;
}

export function isNumericType(dataType: string | null | undefined): boolean {
  return /int|float|decimal|numeric|double|bool/i.test(dataType || '');
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1/dictionary${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = body?.detail;
    const message = Array.isArray(detail)
      ? detail
          .map((d) => `${(d.loc || []).slice(1).join('.')}: ${String(d.msg || '').replace(/^Value error, /, '')}`)
          .join('; ')
      : detail || `Lỗi ${res.status}`;
    throw new Error(message);
  }
  return body as T;
}

const tablePath = (domain: string, table: string) =>
  `/${domain}/tables/${encodeURIComponent(table)}`;

export const listTables = (domain: string) =>
  request<TableListItem[]>(`/${domain}/tables`);

export const getTable = (domain: string, table: string) =>
  request<DatasetDict>(tablePath(domain, table));

export const saveTable = (domain: string, data: DatasetDict, updatedBy: string) => {
  // Bỏ các trường chỉ đọc trước khi gửi.
  const { saved, row_count, updated_at, ...body } = data;
  return request<DatasetDict>(tablePath(domain, data.dataset_name), {
    method: 'PUT',
    body: JSON.stringify({ ...body, updated_by: updatedBy || null }),
  });
};

export const listColumns = (domain: string, table: string) =>
  request<ColumnLite[]>(`${tablePath(domain, table)}/columns`);

export const getValues = (
  domain: string,
  table: string,
  column: string,
  opts: { q?: string; labelColumn?: string; limit?: number } = {},
) => {
  const params = new URLSearchParams({ column });
  if (opts.q) params.set('q', opts.q);
  if (opts.labelColumn) params.set('label_column', opts.labelColumn);
  if (opts.limit) params.set('limit', String(opts.limit));
  return request<ValuesOut>(`${tablePath(domain, table)}/values?${params}`);
};

export const testFilter = (domain: string, table: string, f: FilterDef) =>
  request<{ expr: string; count: number; total: number }>(
    `${tablePath(domain, table)}/test-filter`,
    {
      method: 'POST',
      body: JSON.stringify({ mode: f.mode, conditions: f.conditions, expr: f.expr }),
    },
  );

export const testMetric = (
  domain: string,
  table: string,
  metric: MetricDef,
  filters: FilterDef[],
  columns: ColumnDict[],
  metrics: MetricDef[] = [], // chỉ tiêu khác của bảng — để mở chỉ tiêu dẫn xuất
) =>
  request<{ expr: string; filter_exprs: string[]; value: Scalar | null }>(
    `${tablePath(domain, table)}/test-metric`,
    { method: 'POST', body: JSON.stringify({ metric, filters, columns, metrics }) },
  );

export const grainProfile = (
  domain: string,
  table: string,
  timeColumn: string,
  rowKindColumn?: string | null,
) => {
  const params = new URLSearchParams({ time_column: timeColumn });
  if (rowKindColumn) params.set('row_kind_column', rowKindColumn);
  return request<GrainProfileRow[]>(`${tablePath(domain, table)}/grain-profile?${params}`);
};

export const getRelationships = (domain: string, table: string) =>
  request<RelationshipsOut>(`${tablePath(domain, table)}/relationships`);

export const verifyRelationship = (
  domain: string,
  rel: Pick<RelationshipItem, 'from_table' | 'from_column' | 'to_table' | 'to_column' | 'source'>,
  actor: string,
) =>
  request<RelationshipItem>(`/${domain}/relationships/verify`, {
    method: 'POST',
    body: JSON.stringify({ ...rel, actor: actor || null }),
  });

export const approveRelationship = (domain: string, id: number, actor: string) =>
  request<RelationshipItem>(`/${domain}/relationships/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ actor: actor || null }),
  });

export const revokeRelationship = (domain: string, id: number, actor: string) =>
  request<RelationshipItem>(`/${domain}/relationships/${id}/revoke`, {
    method: 'POST',
    body: JSON.stringify({ actor: actor || null }),
  });

// Số dòng có dữ liệu / số giá trị khác nhau của từng cột — tab Cột dùng để ẩn cột trống hoặc chỉ một giá trị.
export interface ColumnStats {
  total: number;
  columns: Record<string, { filled: number; distinct: number }>;
}

export function getColumnStats(domain: string, table: string): Promise<ColumnStats> {
  return request<ColumnStats>(`/${domain}/tables/${encodeURIComponent(table)}/column-stats`);
}
