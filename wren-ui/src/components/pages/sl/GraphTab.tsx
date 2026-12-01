import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactFlow, { Background, BackgroundVariant, Controls, Edge, Handle, Node, NodeProps, Position } from 'reactflow';
import 'reactflow/dist/style.css';
import styled from 'styled-components';
import { Spin, Switch, message } from 'antd';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import ExportOutlined from '@ant-design/icons/ExportOutlined';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import KeyOutlined from '@ant-design/icons/KeyOutlined';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import { approveRelationship } from '@/components/pages/semanticLayer/api';
import { KIND, T } from '@/components/pages/explore/theme';
import { Btn } from './kit';

// Tab "Sơ đồ": sơ đồ ERD theo Visual Model / joins của Cube — mỗi bảng là một hộp (tên đậm, các cột dùng để nối bên
// dưới), đường nối gấp khúc đi từ đúng dòng cột, chân chim ở phía "nhiều", vạch ở phía "một"; quan hệ chưa duyệt nét
// đứt. Bảng đang mở viền đỏ, các bảng trong view của nó (nối được nhiều → một) tô xanh. Bấm hộp / đường để xem chi tiết.
interface GNode {
  name: string;
  label: string;
  metrics: { name: string; label: string }[];
  subject: string | null;
}
interface GEdge {
  id: number;
  from_table: string;
  from_column: string;
  to_table: string;
  to_column: string;
  status: string;
  cardinality: string | null;
  reason?: string | null;
  warning?: string | null;
}
interface Graph {
  nodes: GNode[];
  edges: GEdge[];
  views: Record<string, string[]>;
}

const COL_W = 300;
const ROW_H = 26;
const HEAD_H = 46;

const Wrap = styled.div`
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  height: 100%;
  min-height: 520px;
  .canvas {
    position: relative;
    min-width: 0;
    background: ${T.panel};
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: hidden;
  }
  .bar {
    position: absolute;
    top: 10px;
    left: 10px;
    right: 10px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    padding: 6px 10px;
    border: 1px solid ${T.line};
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.94);
    font-size: 12.5px;
    color: ${T.text2};
  }
  .bar label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }
  .bar .sp {
    flex: 1;
  }
  .lg {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .lg i {
    display: inline-block;
    width: 22px;
    border-top: 2px solid #3c4043;
  }
  .lg i.d {
    border-top: 2px dashed #9aa0a6;
  }
  .lg b {
    display: inline-block;
    width: 12px;
    height: 12px;
    border-radius: 3px;
    border: 2px solid ${T.brand};
  }
  .lg b.v {
    border-color: #8ab4f8;
    background: #e8f0fe;
  }
  .react-flow__edge.selected .react-flow__edge-path {
    stroke: ${T.brand} !important;
  }
  .react-flow__controls {
    box-shadow: none;
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: hidden;
  }
  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
    .canvas {
      height: 560px;
    }
  }
`;

const Box = styled.div<{ $self: boolean; $view: boolean; $dim: boolean }>`
  width: ${COL_W - 60}px;
  border: ${(p) => (p.$self ? `2px solid ${T.brand}` : `1px solid ${p.$view ? '#8ab4f8' : '#bdc1c6'}`)};
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(60, 64, 67, 0.12);
  opacity: ${(p) => (p.$dim ? 0.45 : 1)};
  overflow: hidden;
  cursor: pointer;
  transition: opacity 0.15s ${T.ease}, box-shadow 0.15s ${T.ease};
  &:hover {
    box-shadow: 0 2px 8px rgba(60, 64, 67, 0.2);
  }
  .h {
    height: ${HEAD_H}px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    border-bottom: 1px solid #e3e5e8;
    background: ${(p) => (p.$self ? '#fce8e6' : p.$view ? '#e8f0fe' : '#f8f9fa')};
  }
  .h b {
    display: block;
    font-size: 13px;
    font-weight: 700;
    color: ${T.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .h small {
    display: block;
    font-family: ${T.mono};
    font-size: 11px;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .h .m {
    font-size: 11px;
    font-weight: 700;
    color: ${KIND.measure.fg};
    background: ${KIND.measure.bg};
    border-radius: 999px;
    padding: 1px 7px;
    white-space: nowrap;
  }
  .r {
    position: relative;
    height: ${ROW_H}px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 12px;
    font-family: ${T.mono};
    font-size: 11.5px;
    color: ${T.text};
  }
  .r + .r {
    border-top: 1px solid #f1f3f4;
  }
  .r .anticon {
    font-size: 10px;
    color: ${T.text3};
  }
  .r.none {
    font-family: inherit;
    color: ${T.text3};
    font-style: italic;
  }
  .react-flow__handle {
    width: 6px;
    height: 6px;
    min-width: 0;
    min-height: 0;
    border: 0;
    background: transparent;
  }
`;

const Side = styled.aside`
  width: 300px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
  @media (max-width: 1100px) {
    width: auto;
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 14px 14px 10px;
    border-bottom: 1px solid ${T.line};
  }
  header .t {
    flex: 1;
    min-width: 0;
  }
  header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  header code {
    font-family: ${T.mono};
    font-size: 12px;
    color: ${T.text2};
  }
  .x {
    appearance: none;
    width: 28px;
    height: 28px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text2};
    cursor: pointer;
  }
  .x:hover {
    background: ${T.hover};
  }
  .b {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px 16px;
    display: grid;
    align-content: start;
    gap: 14px;
    font-size: 13px;
  }
  h4 {
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chips button {
    appearance: none;
    height: 26px;
    padding: 0 10px;
    border: 1px solid #aecbfa;
    border-radius: 999px;
    background: #e8f0fe;
    font: inherit;
    font-size: 12px;
    color: #174ea6;
    cursor: pointer;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  li {
    display: flex;
    gap: 8px;
  }
  .note {
    color: ${T.text2};
    line-height: 1.55;
  }
  .warn {
    display: flex;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    color: #7a4b00;
    background: #fef7e0;
    line-height: 1.5;
  }
  .acts {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
`;

type NodeData = { g: GNode; cols: { name: string; key: boolean; to?: string }[]; self: boolean; view: boolean; dim: boolean };

function TableNode({ data }: NodeProps<NodeData>) {
  return (
    <Box $self={data.self} $view={data.view} $dim={data.dim}>
      <div className="h">
        <span style={{ minWidth: 0 }}>
          <b>{data.g.label}</b>
          <small>{data.g.name}</small>
        </span>
        {data.g.metrics.length > 0 && <span className="m"># {data.g.metrics.length}</span>}
      </div>
      {data.cols.length ? (
        data.cols.map((c) => (
          <div className="r" key={c.name}>
            <Handle type="target" position={Position.Left} id={`${c.name}-t`} />
            {c.key ? <KeyOutlined /> : <span style={{ width: 10 }} />}
            {c.name}
            {c.to && <span style={{ marginLeft: 'auto', color: T.text3, fontFamily: 'inherit' }}>→ {c.to}</span>}
            <Handle type="source" position={Position.Right} id={`${c.name}-s`} />
          </div>
        ))
      ) : (
        <div className="r none">không có cột nối</div>
      )}
    </Box>
  );
}
const nodeTypes = { table: TableNode };

interface Props {
  domain: string;
  table: string;
  editorName?: string;
  onOpenTable: (t: string) => void;
}

export default function GraphTab({ domain, table, editorName = '', onOpenTable }: Props) {
  const [g, setG] = useState<Graph | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCandidates, setShowCandidates] = useState(false); // như Cube: chỉ vẽ join đã khai; bật để xem gợi ý
  const [focusView, setFocusView] = useState(false);
  const [sel, setSel] = useState<{ kind: 'node'; name: string } | { kind: 'edge'; id: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/dictionary/${domain}/graph`);
      if (!res.ok) throw new Error(`Lỗi ${res.status}`);
      setG(await res.json());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [domain]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setSel(null), [table]);

  const view = useMemo(() => new Set([table, ...(g?.views[table] || [])]), [g, table]);

  const { nodes, edges } = useMemo(() => {
    if (!g) return { nodes: [] as Node[], edges: [] as Edge[] };
    const es = g.edges.filter((e) => e.status === 'approved' || showCandidates);
    const names = g.nodes.map((n) => n.name);
    // Hạng từ trái sang phải: bảng "nhiều" (bảng sự kiện) bên trái, bảng danh mục bên phải.
    const parents: Record<string, string[]> = {};
    es.forEach((e) => (parents[e.to_table] = [...(parents[e.to_table] || []), e.from_table]));
    const rank: Record<string, number> = {};
    const rankOf = (t: string, seen: Set<string>): number => {
      if (rank[t] !== undefined) return rank[t];
      if (seen.has(t)) return 0;
      seen.add(t);
      const ps = (parents[t] || []).filter((p) => p !== t);
      rank[t] = ps.length ? 1 + Math.max(...ps.map((p) => rankOf(p, new Set(seen)))) : 0;
      return rank[t];
    };
    names.forEach((n) => rankOf(n, new Set()));
    const cols: Record<string, NodeData['cols']> = {};
    const addCol = (t: string, c: NodeData['cols'][number]) => {
      cols[t] = cols[t] || [];
      const have = cols[t].find((x) => x.name === c.name);
      if (have) {
        have.key = have.key || c.key;
        have.to = have.to || c.to;
      } else cols[t].push(c);
    };
    es.forEach((e) => {
      addCol(e.from_table, { name: e.from_column, key: false, to: e.to_table });
      addCol(e.to_table, { name: e.to_column, key: true });
    });
    const byRank: Record<number, string[]> = {};
    names.forEach((n) => (byRank[rank[n]] = [...(byRank[rank[n]] || []), n]));
    const pos: Record<string, { x: number; y: number }> = {};
    Object.entries(byRank).forEach(([r, list]) => {
      let y = 0;
      list
        .sort((a, b) => Number(view.has(b)) - Number(view.has(a)) || a.localeCompare(b))
        .forEach((n) => {
          pos[n] = { x: Number(r) * COL_W, y };
          y += HEAD_H + Math.max(1, (cols[n] || []).length) * ROW_H + 48;
        });
    });
    const dimOf = (n: string) => focusView && !view.has(n);
    const ns: Node[] = g.nodes.map((n) => ({
      id: n.name,
      type: 'table',
      position: pos[n.name],
      data: { g: n, cols: cols[n.name] || [], self: n.name === table, view: n.name !== table && view.has(n.name), dim: dimOf(n.name) },
    }));
    const eds: Edge[] = es.map((e) => {
      const approved = e.status === 'approved';
      const inView = view.has(e.from_table) && view.has(e.to_table) && approved;
      return {
        id: String(e.id),
        source: e.from_table,
        target: e.to_table,
        sourceHandle: `${e.from_column}-s`,
        targetHandle: `${e.to_column}-t`,
        type: 'smoothstep',
        markerStart: e.cardinality === 'one_to_one' ? 'erd-one' : 'erd-many',
        markerEnd: 'erd-one',
        style: {
          stroke: !approved ? '#9aa0a6' : inView ? '#1a73e8' : '#3c4043',
          strokeWidth: inView ? 1.8 : 1.4,
          strokeDasharray: approved ? undefined : '5 4',
          opacity: focusView && !inView ? 0.25 : 1,
        },
      };
    });
    return { nodes: ns, edges: eds };
  }, [g, table, view, showCandidates, focusView]);

  const node = sel?.kind === 'node' ? g?.nodes.find((n) => n.name === sel.name) : null;
  const edge = sel?.kind === 'edge' ? g?.edges.find((e) => e.id === sel.id) : null;
  const label = (t: string) => g?.nodes.find((n) => n.name === t)?.label || t;

  const approve = async (e: GEdge) => {
    setBusy(true);
    try {
      await approveRelationship(domain, e.id, editorName);
      message.success('Đã duyệt quan hệ.');
      await load();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Wrap>
      <div className="canvas">
        {/* Đầu đường kiểu ERD: chân chim (nhiều), vạch (một) */}
        <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
          <defs>
            <marker id="erd-many" viewBox="0 0 14 14" refX="1" refY="7" markerWidth="14" markerHeight="14" orient="auto-start-reverse">
              <path d="M13 7 L1 1 M13 7 L1 13 M13 7 L1 7" stroke="#5f6368" strokeWidth="1.3" fill="none" />
            </marker>
            <marker id="erd-one" viewBox="0 0 14 14" refX="12" refY="7" markerWidth="14" markerHeight="14" orient="auto-start-reverse">
              <path d="M8 1 L8 13" stroke="#5f6368" strokeWidth="1.5" fill="none" />
            </marker>
          </defs>
        </svg>
        <div className="bar">
          <label>
            <Switch size="small" checked={showCandidates} onChange={setShowCandidates} aria-label="Hiện quan hệ chưa duyệt" />
            Hiện quan hệ chưa duyệt
          </label>
          <label>
            <Switch size="small" checked={focusView} onChange={setFocusView} aria-label="Làm mờ bảng ngoài view" />
            Chỉ làm rõ view của {table}
          </label>
          <span className="sp" />
          <span className="lg">
            <i /> đã duyệt
          </span>
          <span className="lg">
            <i className="d" /> chưa duyệt
          </span>
          <span className="lg">
            <b /> đang mở
          </span>
          <span className="lg">
            <b className="v" /> trong view
          </span>
          <Btn type="button" className="sq" aria-label="Tải lại" title="Tải lại" onClick={load} disabled={loading} style={{ width: 28, height: 28 }}>
            <ReloadOutlined spin={loading} />
          </Btn>
        </div>
        {error ? (
          <div style={{ padding: 60, textAlign: 'center', color: '#a50e0e' }}>{error}</div>
        ) : !g ? (
          <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
            <Spin />
          </div>
        ) : (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.15 }}
            minZoom={0.3}
            maxZoom={1.6}
            nodesConnectable={false}
            nodesDraggable
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_, n) => setSel({ kind: 'node', name: n.id })}
            onEdgeClick={(_, e) => setSel({ kind: 'edge', id: Number(e.id) })}
            onPaneClick={() => setSel(null)}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#dadce0" />
            <Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
        )}
      </div>

      {(node || edge) && (
        <Side aria-label="Chi tiết">
          {node ? (
            <>
              <header>
                <div className="t">
                  <h3>{node.label}</h3>
                  <code>{node.name}</code>
                </div>
                <button type="button" className="x" aria-label="Đóng" onClick={() => setSel(null)}>
                  <CloseOutlined />
                </button>
              </header>
              <div className="b">
                {node.subject && (
                  <div className="note">
                    Thuộc chủ đề <b style={{ color: T.text }}>{node.subject}</b>
                  </div>
                )}
                <div>
                  <h4>View · nối được nhiều → một</h4>
                  {(g?.views[node.name] || []).length ? (
                    <div className="chips">
                      {(g?.views[node.name] || []).map((t) => (
                        <button key={t} type="button" onClick={() => setSel({ kind: 'node', name: t })}>
                          {label(t)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="note">Không nối tới bảng nào.</div>
                  )}
                </div>
                <div>
                  <h4>Chỉ tiêu · {node.metrics.length}</h4>
                  {node.metrics.length ? (
                    <ul>
                      {node.metrics.slice(0, 14).map((m) => (
                        <li key={m.name}>
                          <span style={{ color: KIND.measure.fg, fontFamily: T.mono, fontWeight: 700 }}>#</span>
                          {m.label}
                        </li>
                      ))}
                      {node.metrics.length > 14 && <li style={{ color: T.text3 }}>… và {node.metrics.length - 14} chỉ tiêu khác</li>}
                    </ul>
                  ) : (
                    <div className="note">Chưa có chỉ tiêu.</div>
                  )}
                </div>
                <div className="acts">
                  {node.name !== table && (
                    <Btn type="button" onClick={() => onOpenTable(node.name)}>
                      <ExportOutlined /> Mở bảng
                    </Btn>
                  )}
                  <Btn as="a" href={`/explore?domain=${domain}&root=${node.name}`}>
                    <CompassOutlined /> Khám phá
                  </Btn>
                </div>
              </div>
            </>
          ) : edge ? (
            <>
              <header>
                <div className="t">
                  <h3>
                    {label(edge.from_table)} → {label(edge.to_table)}
                  </h3>
                  <code>
                    {edge.from_table}.{edge.from_column} = {edge.to_table}.{edge.to_column}
                  </code>
                </div>
                <button type="button" className="x" aria-label="Đóng" onClick={() => setSel(null)}>
                  <CloseOutlined />
                </button>
              </header>
              <div className="b">
                <div className="note">
                  {edge.status === 'approved' ? 'Đã duyệt — chatbot dùng để nối bảng.' : 'Chưa duyệt — chatbot chưa dùng.'} Kiểu{' '}
                  <b style={{ color: T.text }}>{edge.cardinality === 'one_to_one' ? 'một ↔ một' : 'nhiều → một'}</b>.
                </div>
                {edge.reason && <div className="note">{edge.reason}</div>}
                {edge.warning && (
                  <div className="warn">
                    <WarningOutlined style={{ marginTop: 3 }} />
                    <span>{edge.warning}</span>
                  </div>
                )}
                <div className="acts">
                  {edge.status !== 'approved' && (
                    <Btn type="button" $kind={edge.warning ? 'danger' : 'primary'} disabled={busy} onClick={() => approve(edge)}>
                      {edge.warning ? 'Vẫn duyệt' : 'Duyệt'}
                    </Btn>
                  )}
                  {edge.from_table !== table && (
                    <Btn type="button" onClick={() => onOpenTable(edge.from_table)}>
                      <ExportOutlined /> Mở {edge.from_table}
                    </Btn>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </Side>
      )}
    </Wrap>
  );
}
