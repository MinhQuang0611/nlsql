import { FormEvent, useEffect, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import styled from 'styled-components';
import { Input } from 'antd';
import { T } from '@/components/pages/explore/theme';
import { GroupChip } from '@/components/pages/access/policy';
import { Avatar, initials, userColor } from '@/components/pages/access/ui';
import {
  AuthUser,
  clearAuth,
  getAuth,
  patchAuthUser,
  setAuth,
} from '@/utils/auth';

// Đăng nhập — theo AuthLayout / LoginForm / PasswordPanel của Metabase: logo trên thẻ, tiêu đề căn giữa "Đăng nhập vào
// …", ô nhập có nhãn, nút rộng hết thẻ, link quên mật khẩu căn giữa; cách đăng nhập khác (ở đây: tài khoản demo — TẠM,
// AUTH_DEMO_ACCOUNTS) nằm sau đường kẻ như các nút Google / SSO của Metabase. Tài khoản đang dùng mật khẩu tạm → bước
// đặt mật khẩu mới trong cùng thẻ.

const Layout = styled.main`
  position: relative;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 32px;
  padding: 32px 16px 48px;
  background: ${T.canvas};
  color: ${T.text};
  -webkit-font-smoothing: antialiased;
  .logo {
    height: 64px;
    width: auto;
  }
`;

const Card = styled.section`
  width: 100%;
  max-width: 494px;
  padding: 56px 56px 48px;
  background: ${T.panel};
  border-radius: 8px;
  box-shadow:
    0 1px 2px rgba(16, 24, 40, 0.04),
    0 4px 12px rgba(16, 24, 40, 0.06);
  @media (max-width: 520px) {
    padding: 40px 24px 32px;
  }
  h1 {
    margin: 0;
    font-size: 20px;
    line-height: 24px;
    font-weight: 700;
    text-align: center;
    letter-spacing: -0.01em;
  }
  .lede {
    margin: 10px 0 0;
    font-size: 14px;
    line-height: 1.5;
    text-align: center;
    color: ${T.text2};
  }
  form {
    margin-top: 40px;
  }
  label {
    display: grid;
    gap: 6px;
    margin-bottom: 20px;
    font-size: 13px;
    font-weight: 700;
    color: ${T.text};
  }
  .ant-input,
  .ant-input-affix-wrapper input {
    color: ${T.text};
    font-weight: 400;
  }
  .ant-input-lg,
  .ant-input-affix-wrapper-lg {
    border-radius: 8px;
  }
  .submit {
    appearance: none;
    width: 100%;
    height: 44px;
    border: 0;
    border-radius: 8px;
    background: ${T.brand};
    color: #fff;
    font: inherit;
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      transform 0.1s ${T.ease};
  }
  .submit:hover:not(:disabled) {
    background: ${T.brandHover};
  }
  .submit:active:not(:disabled) {
    transform: scale(0.98);
  }
  .submit:disabled {
    opacity: 0.6;
    cursor: wait;
  }
  .submit:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .err {
    margin-top: 16px;
    font-size: 13.5px;
    line-height: 1.5;
    text-align: center;
    color: #b42318;
  }
  .forgot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    margin-top: 28px;
  }
  .textlink {
    appearance: none;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 14px;
    font-weight: 700;
    color: ${T.brand};
    cursor: pointer;
  }
  .textlink:hover {
    text-decoration: underline;
  }
  .forgot p {
    margin: 0;
    max-width: 340px;
    font-size: 13px;
    line-height: 1.5;
    text-align: center;
    color: ${T.text2};
  }
`;

const Or = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 32px 0 20px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: ${T.text3};
  &::before,
  &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: ${T.line};
  }
`;

const Providers = styled.div`
  display: grid;
  gap: 10px;
  .auth {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 52px;
    padding: 0 14px;
    border: 1px solid ${T.line};
    border-radius: 8px;
    background: ${T.panel};
    font: inherit;
    text-align: left;
    color: ${T.text};
    cursor: pointer;
    transition:
      border-color 0.12s ${T.ease},
      background 0.12s ${T.ease};
  }
  .auth:hover:not(:disabled) {
    border-color: #b9bec6;
    background: #fafbfc;
  }
  .auth:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .auth:disabled {
    opacity: 0.6;
    cursor: wait;
  }
  .who {
    flex: 1;
    min-width: 0;
    font-size: 14px;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: ${T.mono};
    font-size: 12px;
    color: ${T.text2};
  }
  .skip {
    justify-self: center;
    margin-top: 6px;
    appearance: none;
    border: 0;
    background: none;
    font: inherit;
    font-size: 13.5px;
    color: ${T.text2};
    cursor: pointer;
  }
  .skip:hover {
    color: ${T.text};
    text-decoration: underline;
  }
`;

interface DemoAccount {
  username: string;
  full_name: string;
  role: string;
  groups: string[];
  attributes: Record<string, unknown>;
}

async function post<R>(url: string, body: unknown, token?: string): Promise<R> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.detail || `Lỗi ${res.status}`);
  return data as R;
}

type Login = { token: string; expires_at: number; user: AuthUser };

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<'login' | 'change'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [next1, setNext1] = useState('');
  const [next2, setNext2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [demo, setDemo] = useState<DemoAccount[]>([]);
  const [required, setRequired] = useState(true);

  const target = () => {
    const n = typeof router.query.next === 'string' ? router.query.next : '';
    return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/login')
      ? n
      : '/home';
  };

  // cùng font với các trang quản trị (Be Vietnam Pro — styles/components/kb-admin.less)
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  useEffect(() => {
    fetch('/api/v1/auth/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        setDemo(c?.demo || []);
        setRequired(c?.required !== false);
      })
      .catch(() => undefined);
  }, []);

  // đã đăng nhập (không phải đổi mật khẩu) thì vào thẳng
  useEffect(() => {
    if (!router.isReady) return;
    const a = getAuth();
    if (a && !a.user.must_change_password) router.replace(target());
    else if (a?.user.must_change_password) setStep('change');
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const enter = (r: Login) => {
    setAuth(r);
    try {
      window.localStorage.removeItem('nlsql.viewAs'); // phiên mới: bỏ vai đang đóng của phiên trước
    } catch {
      /* bỏ qua */
    }
  };

  const login = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password)
      return setError('Nhập tên đăng nhập và mật khẩu.');
    setBusy(true);
    setError(null);
    try {
      const r = await post<Login>('/api/v1/auth/login', {
        username: username.trim(),
        password,
      });
      enter(r);
      if (r.user.must_change_password) {
        setStep('change');
        setBusy(false);
      } else window.location.assign(target());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const quick = async (a: DemoAccount) => {
    setBusy(true);
    setError(null);
    clearAuth(); // không gửi token cũ kèm lời gọi đăng nhập nhanh
    try {
      enter(
        await post<Login>('/api/v1/auth/demo-login', { username: a.username }),
      );
      window.location.assign(target());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const change = async (e: FormEvent) => {
    e.preventDefault();
    if (next1.length < 8) return setError('Mật khẩu mới cần ít nhất 8 ký tự.');
    if (next1 !== next2)
      return setError('Hai lần nhập mật khẩu mới chưa khớp.');
    const a = getAuth();
    if (!a) return setStep('login');
    setBusy(true);
    setError(null);
    try {
      await post(
        '/api/v1/auth/password',
        { old_password: password, new_password: next1 },
        a.token,
      );
      patchAuthUser({ must_change_password: false });
      window.location.assign(target());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Layout>
      <Head>
        <title>Đăng nhập · PTIT AI Assistant</title>
      </Head>
      <img className="logo" src="/images/ptit-logo.png" alt="PTIT" />
      <Card aria-labelledby="auth-title">
        {step === 'login' ? (
          <>
            <h1 id="auth-title">Đăng nhập vào PTIT AI Assistant</h1>
            <form onSubmit={login} noValidate>
              <label>
                Tên đăng nhập
                <Input
                  size="large"
                  autoComplete="username"
                  autoFocus
                  placeholder="vd: gv_cntt"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <label>
                Mật khẩu
                <Input.Password
                  size="large"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button type="submit" className="submit" disabled={busy}>
                {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
              </button>
              {error && (
                <div className="err" role="alert">
                  {error}
                </div>
              )}
            </form>
            <div className="forgot">
              <button
                type="button"
                className="textlink"
                onClick={() => setForgot((v) => !v)}
                aria-expanded={forgot}
              >
                Quên mật khẩu?
              </button>
              {forgot && (
                <p>
                  Nhờ quản trị vào trang Phân quyền › ⋯ › Đặt lại mật khẩu để
                  nhận mật khẩu tạm.
                </p>
              )}
            </div>
            {demo.length > 0 && (
              <>
                <Or>hoặc dùng tài khoản demo</Or>
                <Providers>
                  {demo.map((a) => (
                    <button
                      key={a.username}
                      type="button"
                      className="auth"
                      disabled={busy}
                      onClick={() => quick(a)}
                    >
                      <Avatar
                        $bg={userColor(a.username)}
                        $size={28}
                        aria-hidden
                      >
                        {initials(a.full_name || a.username)}
                      </Avatar>
                      <span className="who">{a.full_name || a.username}</span>
                      <span className="meta">
                        {a.groups.map((g) => (
                          <GroupChip key={g}>{g}</GroupChip>
                        ))}
                        {Object.entries(a.attributes || {})
                          .map(([, v]) =>
                            Array.isArray(v) ? v.join(', ') : String(v),
                          )
                          .join(' · ')}
                      </span>
                    </button>
                  ))}
                  {!required && (
                    <button
                      type="button"
                      className="skip"
                      onClick={() => {
                        clearAuth();
                        window.location.assign(target());
                      }}
                    >
                      Tiếp tục không đăng nhập (quyền quản trị)
                    </button>
                  )}
                </Providers>
              </>
            )}
          </>
        ) : (
          <>
            <h1 id="auth-title">Đặt mật khẩu mới</h1>
            <p className="lede">
              Bạn đang dùng mật khẩu tạm do quản trị cấp. Đặt mật khẩu của riêng
              bạn để tiếp tục.
            </p>
            <form onSubmit={change} noValidate>
              {!password && (
                <label>
                  Mật khẩu tạm
                  <Input.Password
                    size="large"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
              )}
              <label>
                Mật khẩu mới
                <Input.Password
                  size="large"
                  autoComplete="new-password"
                  autoFocus
                  placeholder="Ít nhất 8 ký tự"
                  value={next1}
                  onChange={(e) => setNext1(e.target.value)}
                />
              </label>
              <label>
                Nhập lại mật khẩu mới
                <Input.Password
                  size="large"
                  autoComplete="new-password"
                  value={next2}
                  onChange={(e) => setNext2(e.target.value)}
                />
              </label>
              <button type="submit" className="submit" disabled={busy}>
                {busy ? 'Đang lưu…' : 'Lưu và tiếp tục'}
              </button>
              {error && (
                <div className="err" role="alert">
                  {error}
                </div>
              )}
            </form>
          </>
        )}
      </Card>
    </Layout>
  );
}
