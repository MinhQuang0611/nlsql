import { useMemo } from 'react';
import ReactFlow, { Background, BackgroundVariant, Controls, Edge, Handle, Node, NodeProps, Position } from 'reactflow';
import 'reactflow/dist/style.css';
import styled from 'styled-components';
import { T } from '@/components/pages/explore/theme';
import { Asset, Catalog, TYPES, TypeLine, lineage } from './model';

// Đồ thị dòng dõi như tab Lineage của Cube Semantic Catalog: nền chấm, trái → phải theo tầng (bảng nguồn → bảng mô
// hình → chỉ tiêu → chủ đề → nơi dùng), mỗi nút là hộp viền đậm có tên đậm + "icon loại · nguồn", chấm nối ở mép hộp,
// đường cong mảnh màu xám. Tài sản đang xem viền đỏ. Bấm một nút để mở tài sản đó.
const COL_W = 260;
const ROW_H = 92;
const BOX_W = 200;

const Box = styled.div<{ $self: boolean }>`
  width: ${BOX_W}px;
  padding: 12px 14px;
  border: 1.5px solid ${(p) => (p.$self ? T.brand : '#2b3443')};
  border-radius: 6px;
  background: #fff;
  box-shadow: ${(p) => (p.$self ? `0 0 0 3px rgba(188, 38, 38, 0.12)` : 'none')};
  cursor: pointer;
  transition: box-shadow 0.15s ${T.ease}, transform 0.15s ${T.ease};
  &:hover {
    box-shadow: 0 2px 10px rgba(32, 33, 36, 0.14);
    transform: translateY(-1px);
  }
  b {
    display: block;
    margin-bottom: 6px;
    font-size: 14px;
    font-weight: 700;
    color: ${T.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .react-flow__handle {
    width: 6px;
    height: 6px;
    min-width: 0;
    min-height: 0;
    border: 0;
    background: #2b3443;
  }
`;

const Wrap = styled.div`
  position: relative;
  height: 100%;
  min-height: 360px;
  background: #fff;
  .react-flow__controls {
    box-shadow: none;
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: hidden;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 13px;
    color: ${T.text2};
  }
`;

type Data = { a: Asset; self: boolean };

function AssetNode({ data }: NodeProps<Data>) {
  return (
    <Box $self={data.self} title={`${data.a.label} · ${data.a.name}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <b>{data.a.label}</b>
      <TypeLine type={data.a.type} compact />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </Box>
  );
}
const nodeTypes = { asset: AssetNode };

interface Props {
  catalog: Catalog;
  id: string;
  onOpen: (id: string) => void;
  compact?: boolean;
}

export default function LineageGraph({ catalog, id, onOpen, compact }: Props) {
  const { nodes, edges, count } = useMemo(() => {
    const lin = lineage(catalog, id);
    const byId = Object.fromEntries(catalog.assets.map((a) => [a.id, a]));
    const present = lin.nodes.filter((n) => byId[n]);
    // Tầng theo loại: bảng nguồn 0 → bảng mô hình 1 → chỉ tiêu 2 → chủ đề 3 → quy tắc 4 (bỏ tầng trống).
    const orders = Array.from(new Set(present.map((n) => TYPES[byId[n].type].order))).sort((a, b) => a - b);
    const col: Record<string, number> = {};
    present.forEach((n) => (col[n] = orders.indexOf(TYPES[byId[n].type].order)));
    const byCol: Record<number, string[]> = {};
    present.forEach((n) => (byCol[col[n]] = [...(byCol[col[n]] || []), n]));
    const tallest = Math.max(...Object.values(byCol).map((l) => l.length));
    // Thứ tự trong mỗi cột theo vị trí trung bình của các nút nối với nó ở cột trước (barycenter) — đường ít cắt chéo.
    const nb: Record<string, string[]> = {};
    lin.edges.forEach(([a, b]) => {
      (nb[a] = nb[a] || []).push(b);
      (nb[b] = nb[b] || []).push(a);
    });
    const idx: Record<string, number> = {};
    const cols = Object.keys(byCol).map(Number).sort((a, b) => a - b);
    cols.forEach((c, ci) => {
      const list = byCol[c];
      const score = (n: string) => {
        const prev = (nb[n] || []).filter((m) => idx[m] !== undefined);
        return ci === 0 || !prev.length ? Number.MAX_SAFE_INTEGER : prev.reduce((s2, m) => s2 + idx[m], 0) / prev.length;
      };
      list.sort((a, b) => score(a) - score(b) || byId[a].name.localeCompare(byId[b].name));
      list.forEach((n, i) => (idx[n] = i));
    });
    // Cột đầu chưa có cột trước: xếp lại theo cột sau để khớp hàng.
    if (cols.length > 1) {
      const first = byCol[cols[0]];
      const next = (n: string) => {
        const ms = (nb[n] || []).filter((m) => col[m] === cols[1]);
        return ms.length ? ms.reduce((s2, m) => s2 + idx[m], 0) / ms.length : Number.MAX_SAFE_INTEGER;
      };
      first.sort((a, b) => next(a) - next(b));
      first.forEach((n, i) => (idx[n] = i));
      cols.slice(1).forEach((c) => {
        byCol[c].sort((a, b) => {
          const sa = (nb[a] || []).filter((m) => idx[m] !== undefined && col[m] < c);
          const sb = (nb[b] || []).filter((m) => idx[m] !== undefined && col[m] < c);
          const av = sa.length ? sa.reduce((x, m) => x + idx[m], 0) / sa.length : 1e9;
          const bv = sb.length ? sb.reduce((x, m) => x + idx[m], 0) / sb.length : 1e9;
          return av - bv;
        });
        byCol[c].forEach((n, i) => (idx[n] = i));
      });
    }
    const ns: Node[] = [];
    cols.forEach((c) => {
      const list = byCol[c];
      const offset = ((tallest - list.length) * ROW_H) / 2; // căn giữa theo cột cao nhất, như Cube
      list.forEach((n, i) =>
        ns.push({ id: n, type: 'asset', position: { x: c * COL_W, y: offset + i * ROW_H }, data: { a: byId[n], self: n === id } }),
      );
    });
    const es: Edge[] = lin.edges
      .filter(([a, b]) => byId[a] && byId[b])
      .map(([a, b]) => ({ id: `${a}>${b}`, source: a, target: b, type: 'default', style: { stroke: '#9aa0a6', strokeWidth: 1.2 } }));
    return { nodes: ns, edges: es, count: present.length };
  }, [catalog, id]);

  return (
    <Wrap>
      {count <= 1 ? (
        <div className="empty">Tài sản này chưa nối với tài sản nào khác.</div>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: compact ? 0.1 : 0.2, maxZoom: 1.1 }}
          minZoom={0.2}
          maxZoom={1.5}
          nodesConnectable={false}
          nodesDraggable={!compact}
          zoomOnScroll={!compact}
          panOnDrag
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, n) => n.id !== id && onOpen(n.id)}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1.2} color="#d7dadf" />
          {!compact && <Controls showInteractive={false} position="bottom-left" />}
        </ReactFlow>
      )}
    </Wrap>
  );
}
