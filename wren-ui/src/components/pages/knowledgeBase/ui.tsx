import styled from 'styled-components';
import { M } from '@/components/pages/semanticLayer/members';

// Khung chung cho 3 tab của trang Quy định nghiệp vụ, theo kiểu trình sửa của Looker (danh sách bên trái, chi tiết bên
// phải, ô thử ngay cạnh) và cùng hệ màu / thẻ với trang Semantic Layer (styles/components/kb-admin.less).
export const K = {
  ...M,
  brandSoft: '#fdf0ef',
  ok: '#067647',
  okSoft: '#ecfdf3',
  warn: '#b54708',
  warnSoft: '#fffaeb',
  blue: '#175cd3',
  blueSoft: '#eff8ff',
  orange: '#c4320a',
  orangeSoft: '#fff6ed',
  bad: '#b42318',
  badSoft: '#fef3f2',
};

export const EDITOR_KEY = 'semantic-layer-editor-name'; // dùng chung tên người sửa với trang Semantic Layer

export const editorName = () => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(EDITOR_KEY) || null;
  } catch {
    return null;
  }
};

export const formatTime = (iso?: string | null) => {
  if (!iso) return '';
  // Máy chủ lưu giờ UTC không kèm múi giờ (datetime.utcnow) — chuỗi không có Z / ±hh:mm thì đọc là UTC, không phải giờ máy.
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`);
  return isNaN(d.getTime())
    ? iso
    : d.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
};

// Bỏ dấu, thường hoá để tìm "can xuat sac" vẫn ra "cận xuất sắc".
export const fold = (text: string) =>
  (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .trim();

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = body?.detail;
    throw new Error(
      Array.isArray(detail)
        ? detail
            .map((d) => `${(d.loc || []).slice(1).join('.')}: ${d.msg}`)
            .join('; ')
        : detail || `Lỗi ${res.status}`,
    );
  }
  return body as T;
}

/** Danh sách bên trái + phần chi tiết. */
// Khung danh sách + chi tiết, cùng bố cục với Khám phá: danh sách là thanh trắng sát mép trái cao hết màn hình, chi tiết
// cuộn riêng trên nền canvas. Màn hẹp thì xếp dọc, cả trang cuộn.
export const Split = styled.div`
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  height: 100%;
  min-height: 0;
  color: ${K.ink};
  > :last-child {
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding: 20px 24px 32px;
  }
  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
    > :last-child {
      overflow: visible;
      padding: 16px;
    }
  }
`;

/** Cột danh sách: ô tìm, nút lọc, các dòng chọn được (giống thanh chọn bảng ở trang Semantic Layer). */
export const Pane = styled.nav`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: #fff;
  border-right: 1px solid ${K.line};
  overflow: hidden;
  @media (max-width: 1100px) {
    height: 380px;
    border-right: 0;
    border-bottom: 1px solid ${K.line};
  }
  .top {
    padding: 14px 14px 12px;
    border-bottom: 1px solid ${K.line};
    display: grid;
    gap: 10px;
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 6px 8px 12px;
  }
  .label {
    padding: 10px 8px 4px;
    font-size: 12px;
    font-weight: 600;
    color: ${K.muted};
    display: flex;
    justify-content: space-between;
  }
  .item {
    appearance: none;
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) auto;
    align-items: start;
    gap: 10px;
    width: 100%;
    border: 0;
    background: transparent;
    padding: 9px 8px;
    border-radius: 8px;
    font: inherit;
    text-align: left;
    color: ${K.ink};
    cursor: pointer;
    transition: background 0.12s ease;
  }
  .item + .item {
    margin-top: 1px;
  }
  .item:hover {
    background: #f2f4f7;
  }
  .item:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: -2px;
  }
  .item[aria-current='true'] {
    background: ${K.brandSoft};
  }
  .item[aria-current='true'] .t {
    font-weight: 600;
  }
  .item .ic {
    width: 24px;
    height: 24px;
    display: inline-grid;
    place-items: center;
    border-radius: 6px;
    font-size: 12px;
    color: ${K.ink2};
    background: #f2f4f7;
    border: 1px solid ${K.line};
  }
  .item[aria-current='true'] .ic {
    color: ${K.brand};
    background: #fff;
    border-color: #f4c7c3;
  }
  .item .body {
    min-width: 0;
  }
  .item .t {
    display: block;
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1.4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item .s {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-top: 2px;
    font-size: 12.5px;
    line-height: 1.45;
    color: ${K.muted};
  }
  .item .c {
    display: block;
    font-family: ${K.mono};
    font-size: 11.5px;
    color: ${K.muted};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item .side {
    font-size: 12px;
    color: ${K.muted};
    white-space: nowrap;
    padding-top: 2px;
    font-variant-numeric: tabular-nums;
  }
  .item .new {
    font-style: italic;
    color: ${K.muted};
  }
  .empty {
    padding: 28px 12px;
    text-align: center;
    font-size: 13px;
    color: ${K.muted};
  }
  .foot {
    border-top: 1px solid ${K.line};
    padding: 10px 14px;
    font-size: 12.5px;
    color: ${K.muted};
  }
`;

/** Đầu phần chi tiết: tên to, mã, dòng phụ; nút bên phải. */
export const DetailHead = styled.header`
  display: flex;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 16px;
  .grow {
    flex: 1;
    min-width: 0;
  }
  .kb-detail__title {
    word-break: break-word;
  }
  .actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
    padding-top: 2px;
  }
  @media (max-width: 640px) {
    flex-direction: column;
    gap: 10px;
  }
`;

/** Chi tiết: thẻ chính + cột phụ (ô thử / số liệu). */
export const Body = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 312px;
  gap: 24px;
  align-items: start;
  @media (max-width: 1280px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

export const Sheet = styled.div`
  background: #fff;
  border: 1px solid ${K.line};
  border-radius: 12px;
  overflow: hidden;
`;

export const Section = styled.section`
  padding: 20px 24px 14px;
  & + & {
    border-top: 1px solid ${K.line};
  }
  > header {
    margin-bottom: 10px;
  }
  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: ${K.ink};
  }
  > header p {
    margin: 2px 0 0;
    font-size: 13px;
    color: ${K.muted};
  }
  @media (max-width: 640px) {
    padding: 16px 16px 10px;
  }
`;

/** Một dòng nhãn — nội dung trong Section. */
export const Item = styled.div`
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr);
  gap: 16px;
  padding: 11px 0;
  & + & {
    border-top: 1px dashed ${K.line};
  }
  > .k {
    font-size: 13px;
    font-weight: 500;
    color: ${K.muted};
    padding-top: 5px;
  }
  > .v {
    min-width: 0;
    font-size: 14px;
  }
  .help {
    margin-top: 6px;
    font-size: 12.5px;
    color: ${K.muted};
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .none {
    color: ${K.faint};
    font-size: 13.5px;
    display: inline-block;
    padding-top: 4px;
  }
  a.tlink {
    color: ${K.ink};
  }
  a.tlink:hover {
    color: ${K.brand};
    text-decoration: underline;
  }
  @media (max-width: 640px) {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    > .k {
      padding-top: 0;
    }
  }
`;

/** Cột phụ bên phải. */
export const Panel = styled.aside`
  background: #fff;
  border: 1px solid ${K.line};
  border-radius: 12px;
  padding: 20px;
  & + & {
    margin-top: 16px;
  }
  > h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    color: ${K.muted};
  }
  .foot {
    margin-top: 12px;
    font-size: 12.5px;
    line-height: 1.55;
    color: ${K.muted};
  }
`;

/** Nút gọn kiểu Looker: viền mảnh, chính thì nền đỏ, xoá thì chữ đỏ. */
export const Btn = styled.button<{ $kind?: 'primary' | 'danger' | 'quiet' }>`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  border: 1px solid
    ${(p) =>
      p.$kind === 'primary'
        ? K.brand
        : p.$kind === 'quiet'
          ? 'transparent'
          : '#d0d5dd'};
  background: ${(p) =>
    p.$kind === 'primary'
      ? K.brand
      : p.$kind === 'quiet'
        ? 'transparent'
        : '#fff'};
  color: ${(p) =>
    p.$kind === 'primary' ? '#fff' : p.$kind === 'danger' ? '#b42318' : K.ink};
  box-shadow: ${(p) =>
    p.$kind === 'quiet' ? 'none' : '0 1px 2px rgba(16, 24, 40, 0.05)'};
  transition:
    background 0.12s ease,
    border-color 0.12s ease;
  &:hover:not(:disabled) {
    background: ${(p) =>
      p.$kind === 'primary'
        ? '#a51f1f'
        : p.$kind === 'danger'
          ? '#fef3f2'
          : '#f9fafb'};
    border-color: ${(p) =>
      p.$kind === 'primary'
        ? '#a51f1f'
        : p.$kind === 'danger'
          ? '#fda29b'
          : p.$kind === 'quiet'
            ? 'transparent'
            : '#98a2b3'};
  }
  &:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: 2px;
  }
  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  &.sm {
    height: 28px;
    padding: 0 10px;
    font-size: 12.5px;
  }
`;

/** Chip nhỏ: từ khoá, cách gọi, bảng. */
export const Chip = styled.span<{
  $tone?: 'gray' | 'blue' | 'green' | 'orange' | 'amber';
}>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-height: 26px;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1.4;
  border: 1px solid
    ${(p) =>
      ({
        blue: '#b2ddff',
        green: '#abefc6',
        orange: '#f9dbaf',
        amber: '#fedf89',
        gray: '#e4e7ec',
      })[p.$tone || 'gray']};
  background: ${(p) =>
    ({
      blue: K.blueSoft,
      green: K.okSoft,
      orange: K.orangeSoft,
      amber: K.warnSoft,
      gray: '#f9fafb',
    })[p.$tone || 'gray']};
  color: ${(p) =>
    ({
      blue: K.blue,
      green: K.ok,
      orange: K.orange,
      amber: K.warn,
      gray: K.ink2,
    })[p.$tone || 'gray']};
  .code {
    font-family: ${K.mono};
    font-size: 11.5px;
    opacity: 0.8;
  }
  // Chip dạng link: giữ màu chip, không ăn màu link chung của trang.
  a&&:link,
  a&&:visited {
    color: ${(p) =>
      ({
        blue: K.blue,
        green: K.ok,
        orange: K.orange,
        amber: K.warn,
        gray: K.ink2,
      })[p.$tone || 'gray']};
  }
  a&&:hover {
    filter: brightness(0.96);
    border-color: #98a2b3;
  }
`;

export const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`;

/** Câu điều kiện kiểu Looker: [trường] [phép so] [giá trị]. */
export const Sentence = styled.div`
  display: grid;
  gap: 8px;
  .cond {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .join {
    font-size: 11px;
    font-weight: 600;
    color: ${K.blue};
    background: ${K.blueSoft};
    border-radius: 4px;
    padding: 0 6px;
    line-height: 18px;
  }
  .field {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 500;
    color: ${K.ink};
  }
  .field .tb {
    font-weight: 400;
    color: ${K.muted};
    font-size: 12.5px;
  }
  .op {
    font-size: 13px;
    color: ${K.ink2};
    border: 1px solid ${K.line};
    border-radius: 6px;
    padding: 0 8px;
    line-height: 24px;
    background: #fff;
  }
  .val {
    font-size: 13px;
    font-weight: 500;
    line-height: 24px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid #d0d5dd;
    color: ${K.ink};
    background: #fff;
    font-variant-numeric: tabular-nums;
  }
  code.raw {
    font-family: ${K.mono};
    font-size: 12.5px;
    color: ${K.blue};
    overflow-wrap: anywhere;
  }
`;

/** Hộp nhắc (ngoại lệ, cảnh báo). */
export const Callout = styled.div<{ $tone?: 'amber' | 'gray' | 'red' }>`
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 13.5px;
  line-height: 1.55;
  background: ${(p) =>
    p.$tone === 'red'
      ? '#fef3f2'
      : p.$tone === 'gray'
        ? '#f9fafb'
        : K.warnSoft};
  border: 1px solid
    ${(p) =>
      p.$tone === 'red' ? '#fecdca' : p.$tone === 'gray' ? K.line : '#fedf89'};
  color: ${(p) =>
    p.$tone === 'red' ? '#912018' : p.$tone === 'gray' ? K.ink2 : '#93370d'};
  .anticon {
    margin-top: 3px;
  }
`;

/** Trạng thái trống của phần chi tiết. */
export const Blank = styled.div`
  display: grid;
  place-items: center;
  min-height: 360px;
  border: 1px dashed #d0d5dd;
  border-radius: 12px;
  text-align: center;
  color: ${K.muted};
  font-size: 14px;
  padding: 24px;
  h3 {
    margin: 0 0 4px;
    font-size: 16px;
    font-weight: 600;
    color: ${K.ink};
  }
`;

/** Thanh nút cố định ở cuối khi đang sửa. */
export const SaveBar = styled.div`
  position: sticky;
  bottom: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 24px;
  border-top: 1px solid ${K.line};
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(4px);
  .note {
    margin-right: auto;
    font-size: 13px;
    color: ${K.muted};
  }
`;

/** Ô nhập kiểu nhãn nhỏ phía trên (trong chế độ sửa). */
export const Field = styled.label`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 6px;
  min-width: 0;
  > span {
    font-size: 13px;
    font-weight: 500;
    color: ${K.ink2};
  }
  > small {
    font-size: 12.5px;
    color: ${K.muted};
  }
`;
