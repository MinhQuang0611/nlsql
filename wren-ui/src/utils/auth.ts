// Đăng nhập (api/auth.py) — như Cube: mỗi lời gọi /api/v1 mang JWT ở header Authorization: Bearer. Token chỉ ghi ai đang
// đăng nhập; nhóm + thuộc tính server tự tra. Lưu ở localStorage của trình duyệt (SPA, cùng nguồn).

export interface AuthUser {
  username: string;
  full_name: string;
  role: 'viewer' | 'editor' | 'approver' | 'admin' | string;
  groups?: string[];
  attributes?: Record<string, unknown>;
  must_change_password?: boolean;
}

interface Stored {
  token: string;
  expires_at: number; // giây epoch
  user: AuthUser;
}

const KEY = 'nlsql.auth';
export const ROLE_LABEL: Record<string, string> = {
  viewer: 'Người hỏi',
  editor: 'Soạn mô hình',
  approver: 'Duyệt mô hình',
  admin: 'Quản trị',
};

export function getAuth(): Stored | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    const v: Stored | null = raw ? JSON.parse(raw) : null;
    if (!v?.token || !v.user) return null;
    if (v.expires_at && v.expires_at * 1000 < Date.now()) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

export function setAuth(v: Stored) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* trình duyệt chặn localStorage */
  }
}

export function patchAuthUser(user: Partial<AuthUser>) {
  const v = getAuth();
  if (v) setAuth({ ...v, user: { ...v.user, ...user } });
}

export function clearAuth() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* bỏ qua */
  }
}

/** Đăng xuất: bỏ token và cả vai đang đóng, về trang đăng nhập. */
export function logout() {
  clearAuth();
  try {
    window.localStorage.removeItem('nlsql.viewAs');
  } catch {
    /* bỏ qua */
  }
  window.location.assign('/login');
}

/** Người hỏi (viewer) đăng nhập: chỉ trang hỏi dữ liệu, không đổi vai. */
export const isViewer = (u?: AuthUser | null) => u?.role === 'viewer';
/** "Xem với quyền của" chỉ dành cho quản trị — hoặc khi hệ thống chưa bắt đăng nhập và chưa ai đăng nhập (dev mode). */
export const canSudo = (u?: AuthUser | null) => !u || u.role === 'admin';
