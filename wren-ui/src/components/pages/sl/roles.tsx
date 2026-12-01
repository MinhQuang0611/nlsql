import ClockCircleOutlined from '@ant-design/icons/ClockCircleOutlined';
import KeyOutlined from '@ant-design/icons/KeyOutlined';
import { T } from '@/components/pages/explore/theme';

// Màu theo vai trò cột — cùng hệ với trang Khám phá (Looker / Cube): phân nhóm xanh, đo lường cam, thời gian xanh lá;
// khoá xám; thuộc tính và chưa khai không tô.
export const ROLES: Record<string, { label: string; fg: string; bg: string }> = {
  key: { label: 'Khoá', fg: '#5f6368', bg: '#f1f3f4' },
  label: { label: 'Tên hiển thị', fg: '#1967d2', bg: '#e8f0fe' },
  dimension: { label: 'Phân nhóm', fg: '#1967d2', bg: '#e8f0fe' },
  measure: { label: 'Đo lường', fg: '#b3460d', bg: '#fde7d6' },
  time: { label: 'Thời gian', fg: '#137333', bg: '#e6f4ea' },
  row_kind: { label: 'Loại dòng', fg: '#1967d2', bg: '#e8f0fe' },
  attribute: { label: 'Thuộc tính', fg: '#5f6368', bg: '#f8f9fa' },
};

export const roleOf = (role?: string | null) => (role && ROLES[role]) || { label: 'Chưa chọn', fg: T.text3, bg: '#f8f9fa' };

export const isTime = (t?: string | null) => /date|time/i.test(t || '');
export const isNumber = (t?: string | null) => /int|float|decimal|double|numeric|bool/i.test(t || '');

/** Ký hiệu kiểu dữ liệu như Cube: Aa chữ, # số, đồng hồ thời gian, chìa khoá cho khoá. */
export function Glyph({ dataType, role, color }: { dataType?: string | null; role?: string | null; color?: string }) {
  const c = color || roleOf(role).fg;
  const style = { width: 18, flexShrink: 0, display: 'inline-grid', placeItems: 'center', color: c, fontFamily: T.mono, fontSize: 11, fontWeight: 700 } as const;
  if (role === 'key') return <span style={style} aria-hidden><KeyOutlined style={{ fontSize: 12 }} /></span>;
  if (isTime(dataType)) return <span style={style} aria-hidden><ClockCircleOutlined style={{ fontSize: 12 }} /></span>;
  return <span style={style} aria-hidden>{isNumber(dataType) ? '#' : 'Aa'}</span>;
}
