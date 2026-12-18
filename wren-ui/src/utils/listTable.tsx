import { useEffect, useState } from 'react';

// Dùng chung cho các bảng danh sách (Semantic Layer, Quy định nghiệp vụ, FAQ): cột số thứ tự và chiều cao cố định theo
// màn hình — tiêu đề bảng đứng yên, chỉ thân bảng cuộn, phân trang luôn nhìn thấy, khỏi phải kéo cả trang.

// Dòng dữ liệu phải có trường `stt` (đánh trên toàn danh sách đã lọc, không reset theo trang).
export const STT_COLUMN = {
  title: '#',
  key: '__stt',
  width: 52,
  align: 'center' as const,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  render: (_: unknown, r: any) => <span className="gray-7">{r.stt}</span>,
};

export const withStt = <T,>(rows: T[]): (T & { stt: number })[] => rows.map((r, i) => ({ ...r, stt: i + 1 }));

// Thân bảng cao tối đa phần màn hình còn lại (trừ thanh trên, tiêu đề trang, tab, ô tìm kiếm).
export const listScroll = (offset = 420) => ({ y: `max(280px, calc(100vh - ${offset}px))` });

// Phân trang dùng chung, giống tab Cột: số trang 1 2 3…, chọn số dòng / trang, "1–25 / 44 mục". Số thứ tự (stt) đánh trên cả
// danh sách nên sang trang vẫn liên tục. Gọi pager.config(tổng) trong prop `pagination` của Table; resetKey đổi (vd. ô tìm
// kiếm) thì quay về trang 1.
export function usePager(label = 'mục', resetKey: unknown = null, initialSize = 25) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(initialSize);
  useEffect(() => setPage(1), [resetKey]);
  const config = (total: number) => ({
    current: Math.min(page, Math.max(1, Math.ceil(total / size))),
    pageSize: size,
    showSizeChanger: true,
    pageSizeOptions: ['10', '25', '50', '100'],
    locale: { items_per_page: '/ trang' },
    showTotal: (t: number, [a, b]: [number, number]) => `${a}–${b} / ${t} ${label}`,
    onChange: (p: number, s: number) => {
      setPage(s !== size ? 1 : p);
      setSize(s);
    },
  });
  return { config, reset: () => setPage(1) };
}
