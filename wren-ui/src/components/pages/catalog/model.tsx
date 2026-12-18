import TableOutlined from '@ant-design/icons/TableOutlined';
import CodeSandboxOutlined from '@ant-design/icons/CodeSandboxOutlined';
import AppstoreOutlined from '@ant-design/icons/AppstoreOutlined';
import BranchesOutlined from '@ant-design/icons/BranchesOutlined';
import DatabaseOutlined from '@ant-design/icons/DatabaseOutlined';
import { KIND, T } from '@/components/pages/explore/theme';

// Danh mục dữ liệu — theo Semantic Catalog của Cube: tài sản (bảng nguồn, bảng mô hình = cube, chỉ tiêu, chủ đề = view,
// quy tắc có điều kiện = nơi dùng) và dòng dõi giữa chúng. API /api/v1/dictionary/{domain}/catalog.
export type AssetType = 'source' | 'cube' | 'metric' | 'view' | 'rule';

export interface Asset {
  id: string;
  type: AssetType;
  name: string;
  label: string;
  description?: string | null;
  updated_at?: string | null;
  updated_by?: string | null;
  // source
  rows?: number;
  columns?: number | { name: string; label: string | null; data_type: string | null; role: string | null; description: string | null; pii: boolean }[];
  modeled?: boolean;
  // cube
  dataset_type?: string | null;
  filters?: { name: string; label: string; expr: string }[];
  reach?: { table: string; via: [string, string, string] }[];
  // metric
  table?: string;
  expr?: string;
  aggregation?: string;
  default_filters?: string[];
  synonyms?: string[];
  answer_note?: string | null;
  usage?: number;
  // view
  base_tables?: string[];
  tables?: string[];
  release_words?: string[];
  exempt_metrics?: string[];
  // rule
  outcome?: string | null;
  conditions?: string[];
}

export interface Catalog {
  assets: Asset[];
  edges: [string, string][];
}

export const TYPES: Record<AssetType, { label: string; plural: string; group: string; source: string; order: number }> = {
  view: { label: 'Chủ đề', plural: 'Chủ đề (view)', group: 'Mô hình', source: 'semantic layer', order: 3 },
  cube: { label: 'Bảng mô hình', plural: 'Bảng mô hình (cube)', group: 'Mô hình', source: 'semantic layer', order: 1 },
  metric: { label: 'Chỉ tiêu', plural: 'Chỉ tiêu', group: 'Mô hình', source: 'semantic layer', order: 2 },
  source: { label: 'Bảng', plural: 'Bảng trong CSDL', group: 'Nguồn', source: 'clickhouse', order: 0 },
  rule: { label: 'Quy tắc', plural: 'Quy tắc có điều kiện', group: 'Nơi dùng', source: 'chatbot', order: 4 },
};

export function TypeIcon({ type, size = 13 }: { type: AssetType; size?: number }) {
  const style = { fontSize: size, color: type === 'metric' ? KIND.measure.fg : T.text2 };
  if (type === 'source') return <TableOutlined style={style} />;
  if (type === 'cube') return <CodeSandboxOutlined style={style} />;
  if (type === 'view') return <AppstoreOutlined style={style} />;
  if (type === 'rule') return <BranchesOutlined style={style} />;
  return (
    <span style={{ ...style, fontFamily: T.mono, fontWeight: 700, width: size, display: 'inline-block', textAlign: 'center' }} aria-hidden>
      #
    </span>
  );
}

const SHORT: Record<AssetType, string> = { source: 'bảng', cube: 'cube', metric: 'chỉ tiêu', view: 'view', rule: 'quy tắc' };

/** "icon loại · nguồn" như dòng phụ trên thẻ tài sản của Cube; compact = trong nút đồ thị (loại ngắn, chỉ icon nguồn). */
export function TypeLine({ type, compact }: { type: AssetType; compact?: boolean }) {
  const t = TYPES[type];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: T.text2, whiteSpace: 'nowrap' }}>
      <TypeIcon type={type} size={12} />
      {compact ? SHORT[type] : t.label.toLowerCase()}
      {!compact && <span style={{ color: T.text3 }}>·</span>}
      {type === 'source' ? (
        <DatabaseOutlined style={{ fontSize: 11, color: '#e8710a' }} />
      ) : (
        <span style={{ width: 9, height: 9, borderRadius: 2, background: T.brand, display: 'inline-block' }} aria-hidden />
      )}
      {!compact && t.source}
    </span>
  );
}

export const ago = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (isNaN(days)) return '';
  return days <= 0 ? 'Cập nhật hôm nay' : days === 1 ? 'Cập nhật hôm qua' : `Cập nhật ${days} ngày trước`;
};

/**
 * Dòng dõi của một tài sản (như tab Lineage của Cube): mọi nút phía trước + phía sau. Chỉ tiêu chỉ hiện khi đang xem
 * chính chỉ tiêu (cube / view có hàng chục chỉ tiêu — Cube cũng không vẽ measure thành nút).
 */
export function lineage(cat: Catalog, id: string) {
  const fwd: Record<string, string[]> = {};
  const back: Record<string, string[]> = {};
  cat.edges.forEach(([a, b]) => {
    (fwd[a] = fwd[a] || []).push(b);
    (back[b] = back[b] || []).push(a);
  });
  const me = cat.assets.find((a) => a.id === id);
  const keep = (n: string) => n === id || !n.startsWith('metric:');
  const walk = (start: string, adj: Record<string, string[]>) => {
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length) {
      const n = queue.shift() as string;
      (adj[n] || []).forEach((m) => {
        if (!seen.has(m) && keep(m)) {
          seen.add(m);
          queue.push(m);
        }
      });
    }
    return seen;
  };
  const up = walk(id, back);
  const down = walk(id, fwd);
  // Chỉ tiêu: phía sau chỉ là các chủ đề nhận nó; không kéo cả quy tắc của bảng.
  if (me?.type === 'metric') Array.from(down).forEach((n) => !n.startsWith('view:') && down.delete(n));
  const nodes = new Set([id, ...Array.from(up), ...Array.from(down)]);
  const upSide = new Set([id, ...Array.from(up)]);
  const downSide = new Set([id, ...Array.from(down)]);
  // Chỉ giữ cạnh nằm trọn trong nhánh phía trước hoặc trọn trong nhánh phía sau (không vẽ đường tắt cube → view
  // khi đang xem một chỉ tiêu của cube đó).
  const edges = cat.edges.filter(([a, b]) => (upSide.has(a) && upSide.has(b)) || (downSide.has(a) && downSide.has(b)));
  return { nodes: Array.from(nodes), edges, up: up.size, down: down.size };
}
