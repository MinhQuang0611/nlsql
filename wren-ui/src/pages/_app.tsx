import { useEffect } from 'react';
import { AppProps } from 'next/app';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { Spin } from 'antd';
import posthog from 'posthog-js';
import apolloClient from '@/apollo/client';
import { GlobalConfigProvider } from '@/hooks/useGlobalConfig';
import { PostHogProvider } from 'posthog-js/react';
import { ApolloProvider } from '@apollo/client';
import { defaultIndicator } from '@/components/PageLoading';
import { installViewAsFetch } from '@/utils/viewAs';
import { getAuth } from '@/utils/auth';

require('../styles/index.less');

// "Xem với quyền của": mọi fetch tới /api/v1 mang header X-View-As khi quản trị đang đóng vai một tài khoản.
if (typeof window !== 'undefined') installViewAsFetch();

Spin.setDefaultIndicator(defaultIndicator);

// Hệ thống bắt đăng nhập (AUTH_REQUIRED) mà chưa đăng nhập, hoặc đang dùng mật khẩu tạm → trang Đăng nhập.
// Dữ liệu vẫn do server chặn (401) — đây chỉ để không mở ra trang trống.
function AuthGate() {
  const router = useRouter();
  useEffect(() => {
    if (!router.isReady || router.pathname === '/login') return;
    const a = getAuth();
    if (a?.user.must_change_password) {
      router.replace('/login');
      return;
    }
    if (a) return;
    fetch('/api/v1/auth/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (c?.required)
          router.replace(`/login?next=${encodeURIComponent(router.asPath)}`);
      })
      .catch(() => undefined);
  }, [router.isReady, router.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function App({ Component, pageProps }: AppProps) {
  return (
    <>
      <Head>
        <title>PTIT AI</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <GlobalConfigProvider>
        <ApolloProvider client={apolloClient}>
          <PostHogProvider client={posthog}>
            <main className="app">
              <AuthGate />
              <Component {...pageProps} />
            </main>
          </PostHogProvider>
        </ApolloProvider>
      </GlobalConfigProvider>
    </>
  );
}

export default App;
