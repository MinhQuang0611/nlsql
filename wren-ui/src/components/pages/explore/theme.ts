// Trang Khám phá — bám ảnh mẫu Explore của Looker (panel trường bên phải, thanh bộ lọc trên cùng, thanh Kết quả / SQL
// dưới bảng) và Playground của Cube (trường đang chọn tô nền theo loại). Màu loại trường theo cả hai: phân nhóm xanh
// dương, đo lường cam đào, thời gian xanh lá. Đỏ PTIT chỉ cho nút Chạy.
export const T = {
  canvas: '#f6f7f9',
  panel: '#ffffff',
  line: '#e3e5e8',
  lineSoft: '#eef0f2',
  text: '#202124',
  text2: '#5f6368',
  text3: '#80868b',
  hover: '#f3f4f6',
  brand: '#bc2626',
  brandHover: '#a51f1f',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  ease: 'cubic-bezier(0.23, 1, 0.32, 1)',
};

export type Kind = 'dimension' | 'measure' | 'time' | 'filter';

// chữ / nền nhạt / nền tiêu đề cột
export const KIND: Record<Kind, { fg: string; bg: string; head: string; tag: string }> = {
  dimension: { fg: '#1967d2', bg: '#e8f0fe', head: '#e8f0fe', tag: 'ABC' },
  measure: { fg: '#b3460d', bg: '#feefe3', head: '#fde7d6', tag: '123' },
  time: { fg: '#137333', bg: '#e6f4ea', head: '#e6f4ea', tag: '' },
  filter: { fg: '#5f6368', bg: '#f1f3f4', head: '#f1f3f4', tag: '' },
};
