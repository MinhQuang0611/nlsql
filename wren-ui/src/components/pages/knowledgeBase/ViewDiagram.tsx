import { useMemo } from 'react';
import styled from 'styled-components';
import { Tooltip } from 'antd';
import TableOutlined from '@ant-design/icons/TableOutlined';
import { K } from './ui';
import { MemberTable, Members } from './ViewMembers';

// Sơ đồ view — như Data Graph của Cube / LookML Diagram của Looker: bảng chính ở cột đầu, các bảng nối vào xếp theo bậc
// sang phải, đường nối ghi cột dùng để nối và chiều nối; mỗi ô bảng ghi số trường đang đưa cho AI / tổng số trường và
// vài trường tiêu biểu. Bấm một bảng → nhảy tới đúng bảng đó trong danh sách thành phần để tick / bỏ tick.
// Đường nối lấy từ cây nối của chủ đề (joinTree trong SubjectAreasTab — quan hệ đã duyệt, chọn đường rẻ nhất).
export interface DiagramEdge {
  from_table: string;
  from_column: string;
  to_table: string;
  to_column: string;
}

export interface DiagramRow {
  table: string;
  depth: number;
  via?: DiagramEdge;
  fanout?: boolean;
}

const W = 220; // rộng ô bảng
const H = 92; // cao ô bảng
const GAP_X = 172; // khoảng giữa hai bậc: đoạn cong + đoạn thẳng ghi cột nối
const CURVE = 56; // phần cong; phần còn lại nằm ngang ngay trước bảng con để ghi nhãn
const GAP_Y = 14;
const PAD = 8;

const Wrap = styled.div`
  position: relative;
  overflow-x: auto;
  overflow-y: hidden;
  border: 1px solid ${K.line};
  border-radius: 12px;
  background:
    radial-gradient(circle, #e4e7ec 1px, transparent 1px) 0 0 / 16px 16px,
    ${K.alt};
  .canvas {
    position: relative;
  }
  .canvas > svg {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .lbl {
    position: absolute;
    transform: translate(-50%, -50%);
    max-width: ${GAP_X - CURVE - 12}px;
    padding: 1px 6px;
    border-radius: 999px;
    background: #fff;
    border: 1px solid ${K.line};
    font-family: ${K.mono};
    font-size: 10px;
    line-height: 16px;
    color: ${K.muted};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: auto;
  }
  .lbl.fan {
    border-color: #fedf89;
    color: ${K.warn};
  }
`;

const Node = styled.button<{ $base: boolean; $empty: boolean }>`
  appearance: none;
  position: absolute;
  width: ${W}px;
  height: ${H}px;
  display: grid;
  align-content: start;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid ${(p) => (p.$base ? K.brand : K.line)};
  border-radius: 10px;
  background: #fff;
  box-shadow: ${(p) =>
    p.$base
      ? `0 0 0 3px ${K.brandSoft}`
      : '0 1px 2px rgba(16, 24, 40, 0.04)'};
  font: inherit;
  text-align: left;
  cursor: pointer;
  opacity: ${(p) => (p.$empty ? 0.62 : 1)};
  transition:
    border-color 0.12s cubic-bezier(0.23, 1, 0.32, 1),
    box-shadow 0.12s cubic-bezier(0.23, 1, 0.32, 1);
  &:hover {
    border-color: ${(p) => (p.$base ? K.brand : '#98a2b3')};
    opacity: 1;
  }
  &:focus-visible {
    outline: 2px solid ${K.blue};
    outline-offset: 2px;
  }
  &:active {
    transform: scale(0.98);
  }
  .h {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 13px;
    font-weight: 600;
    color: ${K.ink};
  }
  .h .anticon {
    flex: none;
    display: inline-flex;
    color: ${(p) => (p.$base ? K.brand : K.faint)};
    font-size: 12px;
  }
  .h .t {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 8px;
    white-space: nowrap;
    font-size: 11.5px;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
  .meta b {
    font-weight: 600;
    color: ${K.ink2};
  }
  .bar {
    flex: 0 0 34px;
    height: 4px;
    border-radius: 2px;
    background: #eef0f3;
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: ${(p) => (p.$base ? K.brand : '#1967d2')};
  }
  .m {
    color: #b3460d;
    font-weight: 600;
  }
  .s {
    font-size: 11px;
    color: ${K.faint};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

interface Props {
  rows: DiagramRow[];
  members: Members;
  byName: Record<string, MemberTable>;
  labelOf: (t: string) => string;
  onPick?: (table: string) => void;
}

export default function ViewDiagram({
  rows,
  members,
  byName,
  labelOf,
  onPick,
}: Props) {
  // Bố cục cây trái → phải: lá xếp lần lượt, nút cha nằm giữa các con.
  const layout = useMemo(() => {
    const kids: Record<number, number[]> = {};
    const parentOf: number[] = [];
    const stack: number[] = [];
    rows.forEach((r, i) => {
      while (stack.length && rows[stack[stack.length - 1]].depth >= r.depth)
        stack.pop();
      parentOf[i] = stack.length ? stack[stack.length - 1] : -1;
      if (parentOf[i] >= 0) (kids[parentOf[i]] = kids[parentOf[i]] || []).push(i);
      stack.push(i);
    });
    const slot: number[] = [];
    let leaf = 0;
    const place = (i: number): number => {
      const c = kids[i] || [];
      slot[i] = c.length
        ? c.map(place).reduce((a, b) => a + b, 0) / c.length
        : leaf++;
      return slot[i];
    };
    rows.forEach((r, i) => parentOf[i] === -1 && place(i));
    const depth = Math.max(0, ...rows.map((r) => r.depth));
    return {
      parentOf,
      pos: rows.map((r, i) => ({
        x: PAD + r.depth * (W + GAP_X),
        y: PAD + slot[i] * (H + GAP_Y),
      })),
      width: PAD * 2 + (depth + 1) * W + depth * GAP_X,
      height: PAD * 2 + Math.max(1, leaf) * (H + GAP_Y) - GAP_Y,
    };
  }, [rows]);

  const dims = new Set(members.dimensions);
  const measures = new Set(members.measures);

  return (
    <Wrap role="group" aria-label="Sơ đồ view: bảng chính và các bảng nối vào">
      <div
        className="canvas"
        style={{ width: layout.width, height: layout.height }}
      >
        <svg width={layout.width} height={layout.height} aria-hidden>
          {rows.map((r, i) => {
            const p = layout.parentOf[i];
            if (p < 0) return null;
            const a = layout.pos[p];
            const b = layout.pos[i];
            const x1 = a.x + W;
            const y1 = a.y + H / 2;
            const x2 = b.x;
            const y2 = b.y + H / 2;
            const xc = x1 + CURVE;
            const mx = (x1 + xc) / 2;
            return (
              <path
                key={r.table}
                d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${xc},${y2} L${x2},${y2}`}
                fill="none"
                stroke={r.fanout ? '#f79009' : '#98a2b3'}
                strokeWidth={1.5}
                strokeDasharray={r.fanout ? '4 3' : undefined}
              />
            );
          })}
        </svg>
        {rows.map((r, i) => {
          const p = layout.parentOf[i];
          if (p < 0 || !r.via) return null;
          const a = layout.pos[p];
          const b = layout.pos[i];
          const e = r.via;
          return (
            <Tooltip
              key={`l${r.table}`}
              title={`${r.fanout ? 'Một → nhiều (dễ nhân dòng)' : 'Nhiều → một'} · ${e.from_table}.${e.from_column} = ${e.to_table}.${e.to_column}`}
            >
              <span
                className={`lbl${r.fanout ? ' fan' : ''}`}
                style={{
                  left: (a.x + W + CURVE + b.x) / 2,
                  top: b.y + H / 2,
                }}
              >
                {e.from_column === e.to_column
                  ? e.from_column
                  : `${e.from_column} = ${e.to_column}`}
              </span>
            </Tooltip>
          );
        })}
        {rows.map((r, i) => {
          const t = r.table;
          const cols = byName[t]?.columns || [];
          const picked = cols.filter((c) => dims.has(`${t}.${c.name}`));
          const nMetrics = (byName[t]?.metrics || []).filter((m) =>
            measures.has(m.name),
          ).length;
          const base = r.depth === 0;
          const pct = cols.length ? (picked.length / cols.length) * 100 : 0;
          const sample = picked
            .slice(0, 3)
            .map((c) => members.labels?.[`${t}.${c.name}`] || c.label)
            .join(' · ');
          return (
            <Node
              key={t}
              type="button"
              $base={base}
              $empty={!picked.length && !nMetrics}
              style={{ left: layout.pos[i].x, top: layout.pos[i].y }}
              onClick={() => onPick?.(t)}
              title={`${labelOf(t)} (${t}) — bấm để xem / tick trường của bảng này`}
            >
              <span className="h">
                <TableOutlined />
                <span className="t">{labelOf(t)}</span>
              </span>
              <span className="meta">
                <span className="bar" aria-hidden>
                  <i style={{ width: `${Math.max(picked.length ? 6 : 0, pct)}%` }} />
                </span>
                <span>
                  <b>{picked.length}</b>/{cols.length} trường
                </span>
              </span>
              <span className="s">
                {base ? (
                  <>
                    Bảng chính
                    {nMetrics > 0 && (
                      <>
                        {' · '}
                        <span className="m">{nMetrics} chỉ tiêu</span>
                      </>
                    )}
                  </>
                ) : (
                  sample || 'chưa đưa trường nào cho AI'
                )}
              </span>
            </Node>
          );
        })}
      </div>
    </Wrap>
  );
}
