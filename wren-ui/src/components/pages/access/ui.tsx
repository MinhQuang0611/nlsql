import styled from 'styled-components';
import { K } from '@/components/pages/knowledgeBase/ui';

// Khung chung trang Phân quyền — theo trang Admin của Metabase (PeopleListingApp, PermissionsEditorContent):
// tiêu đề + mô tả, thanh công cụ [ô tìm (giãn hết) | nút chính], bảng nội dung viền mảnh, chân bảng đếm số.

export interface Account {
  id: string;
  username: string;
  full_name: string;
  role: string;
  groups: string[];
  attributes: Record<string, string | string[]>;
  active: boolean;
  has_password?: boolean;
  last_login_at?: string | null;
  must_change_password?: boolean;
}

export const ROLE: Record<string, string> = {
  viewer: 'Người hỏi',
  editor: 'Soạn mô hình',
  approver: 'Duyệt mô hình',
  admin: 'Quản trị',
};

export const Page = styled.div`
  overflow-y: auto;
  min-height: 0;
  padding: 32px 40px 64px;
  @media (max-width: 760px) {
    padding: 20px 12px 48px;
  }
  .inner {
    max-width: 1160px;
    margin: 0 auto;
  }
`;

export const Head = styled.header`
  margin-bottom: 24px;
  h2 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: ${K.ink};
  }
  p {
    margin: 6px 0 0;
    max-width: 720px;
    font-size: 14px;
    line-height: 1.55;
    color: ${K.muted};
  }
  p code {
    font-family: ${K.mono};
    font-size: 12.5px;
    white-space: nowrap;
    color: #93370d;
    background: #fffaeb;
    border-radius: 4px;
    padding: 1px 5px;
  }
`;

export const Toolbar = styled.div`
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 16px;
  .grow {
    flex: 1;
    min-width: 0;
    max-width: 420px;
  }
  .sp {
    flex: 1;
  }
`;

/** Bảng nội dung kiểu ContentTable của Metabase: chữ tiêu đề nhỏ đậm màu nhạt, dòng cao, viền dưới mảnh. */
export const ContentTable = styled.table`
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  background: #fff;
  border: 1px solid ${K.line};
  border-radius: 8px;
  overflow: hidden;
  th {
    text-align: left;
    padding: 12px 16px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: ${K.muted};
    background: ${K.alt};
    border-bottom: 1px solid ${K.line};
    white-space: nowrap;
  }
  td {
    padding: 14px 16px;
    font-size: 14px;
    color: ${K.ink};
    border-bottom: 1px solid ${K.line};
    vertical-align: middle;
  }
  tbody tr:last-child td {
    border-bottom: 0;
  }
  tbody tr {
    transition: background 0.12s cubic-bezier(0.23, 1, 0.32, 1);
  }
  tbody tr:hover td {
    background: #fafbfc;
  }
  td.muted {
    color: ${K.muted};
  }
  td.mono {
    font-family: ${K.mono};
    font-size: 13px;
    color: ${K.ink2};
  }
  td.right,
  th.right {
    text-align: right;
  }
  tfoot td {
    padding: 14px 16px;
    font-size: 13px;
    font-weight: 700;
    color: ${K.ink2};
    background: #fff;
    border-top: 1px solid ${K.line};
    border-bottom: 0;
  }
`;

// Ảnh đại diện màu theo người (userToColor của Metabase): cố định theo tên đăng nhập, chữ trắng.
const AVATAR = [
  '#4e5ba6',
  '#2e90fa',
  '#0e9384',
  '#7a5af8',
  '#c4320a',
  '#dd2590',
  '#155b75',
  '#6172f3',
  '#088ab2',
];
export function userColor(username: string) {
  let h = 0;
  for (let i = 0; i < username.length; i++)
    h = (h * 31 + username.charCodeAt(i)) >>> 0;
  return AVATAR[h % AVATAR.length];
}

export const Avatar = styled.span<{ $bg: string; $size?: number }>`
  display: inline-grid;
  place-items: center;
  flex: none;
  width: ${(p) => p.$size || 32}px;
  height: ${(p) => p.$size || 32}px;
  border-radius: 999px;
  background: ${(p) => p.$bg};
  color: #fff;
  font-size: ${(p) => Math.round((p.$size || 32) * 0.38)}px;
  font-weight: 700;
  letter-spacing: 0.02em;
`;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/** "vừa xong", "5 phút trước", "hôm qua", "3 ngày trước"… — như dayjs().fromNow() ở danh sách người của Metabase. */
export function fromNow(iso?: string | null) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ trước`;
  if (s < 2 * 86400) return 'hôm qua';
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} ngày trước`;
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Nút ⋯ cuối dòng. */
export const IconButton = styled.button`
  appearance: none;
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: ${K.muted};
  cursor: pointer;
  font-size: 16px;
  &:hover {
    background: #f2f4f7;
    color: ${K.ink};
  }
  &:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: 1px;
  }
`;

/** Ô tìm có biểu tượng (SearchFilter của Metabase). */
export const Search = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #d0d5dd;
  border-radius: 8px;
  background: #fff;
  color: ${K.muted};
  &:focus-within {
    border-color: ${K.brand};
    box-shadow: 0 0 0 3px rgba(188, 38, 38, 0.12);
  }
  input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    font: inherit;
    font-size: 14px;
    color: ${K.ink};
  }
  input::placeholder {
    color: ${K.faint};
  }
`;

/** Nút chính cỡ lớn (Button variant="filled" size="lg"). */
export const PrimaryButton = styled.button`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 18px;
  border: 0;
  border-radius: 8px;
  background: ${K.brand};
  color: #fff;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.12s ease,
    transform 0.1s ease;
  &:hover {
    background: #a51f1f;
  }
  &:active {
    transform: scale(0.98);
  }
  &:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: 2px;
  }
  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`;

/** Tab trạng thái trên bảng (Active / Deactivated của Metabase). */
export const StatusTabs = styled.div`
  display: flex;
  gap: 24px;
  margin: -4px 0 16px;
  border-bottom: 1px solid ${K.line};
  button {
    appearance: none;
    padding: 8px 0 10px;
    border: 0;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    background: none;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    color: ${K.muted};
    cursor: pointer;
  }
  button[aria-selected='true'] {
    color: ${K.brand};
    border-bottom-color: ${K.brand};
  }
`;
