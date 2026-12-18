import styled from 'styled-components';
import ClockCircleOutlined from '@ant-design/icons/ClockCircleOutlined';

// Thành phần dùng chung để hiển thị "trường" (cột, chỉ tiêu, điều kiện lọc) theo kiểu danh sách member của Cube Playground
// / field picker của Looker: icon theo kiểu dữ liệu (# số, Aa chữ, đồng hồ thời gian) và nhãn vai trò có chấm màu
// (đo lường màu cam như Looker tô measure). Màu theo styles/components/kb-admin.less.
export const M = {
  ink: '#1f2329',
  ink2: '#475467',
  muted: '#667085',
  faint: '#98a2b3',
  line: '#eaecf0',
  alt: '#f9fafb',
  brand: '#bc2626',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

export const ROLE_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  key: { label: 'Khoá', color: '#b54708', bg: '#fffaeb' },
  label: { label: 'Tên hiển thị', color: '#0b4a6f', bg: '#e0f2fe' },
  measure: { label: 'Đo lường', color: '#c4320a', bg: '#fff6ed' },
  dimension: { label: 'Phân nhóm', color: '#175cd3', bg: '#eff8ff' }, // Cube / Looker: dimension xanh dương
  time: { label: 'Thời gian', color: '#067647', bg: '#ecfdf3' }, // Cube: time xanh lá
  row_kind: { label: 'Loại dòng', color: '#c11574', bg: '#fdf2fa' },
  attribute: { label: 'Thuộc tính', color: '#667085', bg: '#f9fafb' },
};

export type TypeKind = 'number' | 'text' | 'time';

export function typeKind(dataType?: string | null): TypeKind {
  const t = (dataType || '').toLowerCase();
  if (/date|time/.test(t)) return 'time';
  if (/int|float|decimal|double|numeric|real|bool/.test(t)) return 'number';
  return 'text';
}

const Glyph = styled.span<{ $role?: string | null }>`
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  display: inline-grid;
  place-items: center;
  border-radius: 6px;
  font-family: ${M.mono};
  font-size: 11.5px;
  font-weight: 600;
  color: ${(p) => (p.$role && ROLE_STYLE[p.$role] ? ROLE_STYLE[p.$role].color : M.muted)};
  background: ${(p) => (p.$role && ROLE_STYLE[p.$role] ? ROLE_STYLE[p.$role].bg : M.alt)};
  border: 1px solid ${M.line};
`;

/** Ô icon kiểu dữ liệu, tô theo vai trò của trường. */
export function TypeIcon({ dataType, role }: { dataType?: string | null; role?: string | null }) {
  const kind = typeKind(dataType);
  return (
    <Glyph $role={role} aria-hidden>
      {kind === 'time' ? <ClockCircleOutlined style={{ fontSize: 12 }} /> : kind === 'number' ? '#' : 'Aa'}
    </Glyph>
  );
}

const Pill = styled.span<{ $color: string; $bg: string }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px 0 8px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  color: ${(p) => p.$color};
  background: ${(p) => p.$bg};
  &::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }
`;

/** Nhãn vai trò có chấm màu; chưa chọn vai trò thì hiện gạch xám. */
export function RolePill({ role }: { role?: string | null }) {
  const st = role ? ROLE_STYLE[role] : null;
  if (!st) return <span style={{ color: M.faint, fontSize: 13 }}>Chưa chọn</span>;
  return (
    <Pill $color={st.color} $bg={st.bg}>
      {st.label}
    </Pill>
  );
}

/** Tên trường hai dòng: tên tiếng Việt đậm, tên kỹ thuật dạng mã bên dưới. */
export const FieldName = styled.span`
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  .txt {
    min-width: 0;
  }
  .vi {
    display: block;
    font-size: 14px;
    font-weight: 500;
    color: ${M.ink};
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .vi.none {
    font-weight: 400;
    color: ${M.muted};
  }
  .code {
    display: block;
    font-family: ${M.mono};
    font-size: 12px;
    color: ${M.muted};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

/** Hàng nút lọc có số đếm (kiểu nút "Cubes / Views" của Cube). */
export const Segments = styled.div`
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: #f2f4f7;
  overflow-x: auto;
  scrollbar-width: none;
  &::-webkit-scrollbar {
    display: none;
  }
  button {
    appearance: none;
    flex-shrink: 0;
    border: 0;
    height: 30px;
    padding: 0 12px;
    border-radius: 8px;
    background: transparent;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${M.muted};
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.12s ease, color 0.12s ease;
  }
  button:hover {
    color: ${M.ink};
  }
  button[aria-pressed='true'] {
    background: #fff;
    color: ${M.ink};
    box-shadow: 0 1px 2px rgba(16, 24, 40, 0.08);
  }
  button:focus-visible {
    outline: 2px solid ${M.brand};
    outline-offset: 1px;
  }
  b {
    margin-left: 6px;
    font-weight: 600;
    color: ${M.faint};
    font-variant-numeric: tabular-nums;
  }
  button[aria-pressed='true'] b {
    color: ${M.ink2};
  }
`;
