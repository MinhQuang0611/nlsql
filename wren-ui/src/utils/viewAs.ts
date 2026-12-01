// "Xem với quyền của" — như Sudo as user của Looker / View as của Power BI / security context ở Playground của Cube.
// Chọn một tài khoản thì mọi lời gọi /api/v1/* của trang mang header X-View-As; server tự tra nhóm + thuộc tính của tài
// khoản đó (api/access_middleware.py) — trình duyệt chỉ gửi tên đăng nhập, không gửi quyền. Hệ thống chưa có đăng
// nhập: đây là công cụ để quản trị thử quyền / demo, không phải bảo mật.

import { canSudo, clearAuth, getAuth } from '@/utils/auth';

export interface ViewAsUser {
  username: string;
  full_name?: string;
  groups?: string[];
  attributes?: Record<string, unknown>;
}

const KEY = 'nlsql.viewAs';
export const VIEW_AS_HEADER = 'X-View-As';

// Trang người bị giới hạn dùng được (khớp danh sách cho phép ở api/access_middleware.py).
export const VIEWER_PATHS = ['/home', '/stream', '/explore', '/dashboards'];

export function getViewAs(): ViewAsUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v.username === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** Đổi người xem rồi nạp lại trang — mọi dữ liệu trên trang lấy lại theo quyền mới (như Looker mở phiên sudo mới). */
export function setViewAs(user: ViewAsUser | null, goTo?: string) {
  try {
    if (user) window.localStorage.setItem(KEY, JSON.stringify(user));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* trình duyệt chặn localStorage — không đổi được người xem */
  }
  if (goTo) window.location.assign(goTo);
  else window.location.reload();
}

let installed = false;

/** Gắn header vào mọi fetch tới /api/v1 cùng nguồn (không gửi ra dịch vụ ngoài như STT):
 *  - Authorization: Bearer <token> khi đã đăng nhập (utils/auth.ts);
 *  - X-View-As khi đang "xem với quyền của" — chỉ quản trị / dev mode (người hỏi đăng nhập thì server bỏ qua).
 *  Server trả 401 (token hết hạn / bị thu hồi) thì về trang đăng nhập. */
export function installViewAsFetch() {
  if (installed || typeof window === 'undefined' || !window.fetch) return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL;
    try {
      const raw =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      url = new URL(raw, window.location.origin);
    } catch {
      return original(input, init);
    }
    if (
      url.origin !== window.location.origin ||
      !url.pathname.startsWith('/api/v1/')
    )
      return original(input, init);
    const auth = getAuth();
    const who = getViewAs();
    if (!auth && !who) return original(input, init);
    const headers = new Headers(
      init?.headers ||
        (input instanceof Request ? input.headers : undefined) ||
        undefined,
    );
    if (auth) headers.set('Authorization', `Bearer ${auth.token}`);
    if (who && canSudo(auth?.user)) headers.set(VIEW_AS_HEADER, who.username);
    const res = await original(input, { ...init, headers });
    if (
      res.status === 401 &&
      auth &&
      !url.pathname.startsWith('/api/v1/auth/') &&
      window.location.pathname !== '/login'
    ) {
      clearAuth();
      window.location.assign(
        `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
      );
    }
    return res;
  };
}

/** "khoa · KCN1" — nhóm và giá trị thuộc tính, gọn cho một dòng. */
export function scopeText(u: Pick<ViewAsUser, 'groups' | 'attributes'>) {
  const attrs = Object.values(u.attributes || {})
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .map(String);
  return [...(u.groups || []), ...attrs].join(' · ');
}
