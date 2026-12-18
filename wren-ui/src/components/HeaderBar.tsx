import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { Button, Layout, Space, Typography } from 'antd';
import LoginOutlined from '@ant-design/icons/LoginOutlined';
import styled from 'styled-components';
import LogoBar from '@/components/LogoBar';
import { Path } from '@/utils/enum';
import Deploy from '@/components/deploy/Deploy';
import ViewAsMenu from '@/components/ViewAsMenu';
import AccountMenu from '@/components/AccountMenu';
import { VIEWER_PATHS, getViewAs } from '@/utils/viewAs';
import { AuthUser, canSudo, getAuth, isViewer } from '@/utils/auth';

const { Text } = Typography;

const { Header } = Layout;

const StyledButton = styled(Button)<{ $isHighlight: boolean }>`
  background: ${(props) =>
    props.$isHighlight ? 'rgba(255, 255, 255, 0.20)' : 'transparent'};
  font-weight: ${(props) => (props.$isHighlight ? '700' : 'normal')};
  border: none;
  color: var(--gray-1);

  &:hover,
  &:focus {
    background: ${(props) =>
      props.$isHighlight
        ? 'rgba(255, 255, 255, 0.20)'
        : 'rgba(255, 255, 255, 0.05)'};
    color: var(--gray-1);
  }
`;

const LoginLink = styled.a`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: rgba(255, 255, 255, 0.86);
  font-size: 13px;
  white-space: nowrap;
  &:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.06);
  }
  @media (max-width: 1599px) {
    width: 28px;
    padding: 0;
    justify-content: center;
    .lb {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
  }
`;

const StyledHeader = styled(Header)<{ $sudo?: boolean }>`
  height: 48px;
  border-bottom: 1px solid var(--gray-5);
  /* đang "xem với quyền của" ai đó: vạch hổ phách, như thanh báo sudo của Looker — trong 48px, không đẩy trang */
  box-shadow: ${(p) => (p.$sudo ? 'inset 0 -2px 0 #fdb022' : 'none')};
  background: var(--gray-10);
  padding: 10px 16px;
  // Màn hình hẹp: hàng menu cuộn ngang bên trong thanh, không đẩy cả trang tràn ngang (trước rộng 959px ở 390px).
  .hb-main {
    min-width: 0;
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
    &::-webkit-scrollbar {
      display: none;
    }
  }
  @media (max-width: 640px) {
    .hb-brand {
      display: none !important;
    }
  }
`;

export default function HeaderBar() {
  const router = useRouter();
  const { pathname } = router;
  const showNav = !pathname.startsWith(Path.Onboarding);
  const isModeling = pathname.startsWith(Path.Modeling);
  // Người đăng nhập (utils/auth.ts) và vai đang đóng ("Xem với quyền của" — chỉ quản trị / dev mode). Người hỏi đăng
  // nhập hoặc đang đóng vai người hỏi: chỉ các trang hỏi dữ liệu (server cũng chặn — api/access_middleware.py).
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sudo, setSudo] = useState(false);
  useEffect(() => {
    const u = getAuth()?.user || null;
    setUser(u);
    setSudo(!!getViewAs() && canSudo(u));
  }, []);
  const restricted = sudo || isViewer(user);
  useEffect(() => {
    if (
      restricted &&
      pathname !== '/' &&
      !VIEWER_PATHS.some((p) => pathname.startsWith(p))
    )
      router.replace(Path.Home);
  }, [restricted, pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  const admin = !restricted;
  const manager = admin && (!user || user.role === 'admin'); // quản lý tài khoản / phân quyền

  return (
    <StyledHeader $sudo={sudo}>
      <div
        className="d-flex justify-space-between align-center"
        style={{ marginTop: -2 }}
      >
        <Space size={[24, 0]} className="hb-main">
          <LogoBar />
          <Text
            strong
            className="hb-brand"
            style={{ fontSize: 16, color: '#FFF', whiteSpace: 'nowrap' }}
          >
            PTIT AI Assistant
          </Text>
          {showNav && (
            <Space size={[4, 0]}>
              <StyledButton
                shape="round"
                size="small"
                $isHighlight={pathname.startsWith(Path.Home)}
                onClick={() => router.push(Path.Home)}
              >
                Trang chủ
              </StyledButton>
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.Modeling)}
                  onClick={() => router.push(Path.Modeling)}
                >
                  Mô hình hóa
                </StyledButton>
              )}
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.SemanticLayer)}
                  onClick={() => router.push(Path.SemanticLayer)}
                >
                  Semantic Layer
                </StyledButton>
              )}
              <StyledButton
                shape="round"
                size="small"
                $isHighlight={pathname.startsWith(Path.Explore)}
                onClick={() => router.push(Path.Explore)}
              >
                Khám phá
              </StyledButton>
              <StyledButton
                shape="round"
                size="small"
                $isHighlight={pathname.startsWith(Path.Dashboards)}
                onClick={() => router.push(Path.Dashboards)}
              >
                Dashboard
              </StyledButton>
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.Catalog)}
                  onClick={() => router.push(Path.Catalog)}
                >
                  Danh mục
                </StyledButton>
              )}
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.BusinessRules)}
                  onClick={() => router.push(Path.BusinessRules)}
                >
                  Quy định nghiệp vụ
                </StyledButton>
              )}
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.Faq)}
                  onClick={() => router.push(Path.Faq)}
                >
                  FAQ
                </StyledButton>
              )}
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.Knowledge)}
                  onClick={() => router.push(Path.KnowledgeQuestionSQLPairs)}
                >
                  Kho kiến thức
                </StyledButton>
              )}
              {admin && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.APIManagement)}
                  onClick={() => router.push(Path.APIManagementHistory)}
                >
                  API
                </StyledButton>
              )}
              {manager && (
                <StyledButton
                  shape="round"
                  size="small"
                  $isHighlight={pathname.startsWith(Path.Access)}
                  onClick={() => router.push(Path.Access)}
                >
                  Phân quyền
                </StyledButton>
              )}
            </Space>
          )}
        </Space>
        <Space size={[12, 0]} style={{ flexShrink: 0, marginLeft: 12 }}>
          {isModeling && <Deploy />}
          {showNav && canSudo(user) && <ViewAsMenu />}
          {showNav && user && <AccountMenu user={user} />}
          {showNav && !user && (
            <LoginLink href="/login" title="Đăng nhập">
              <LoginOutlined />
              <span className="lb">Đăng nhập</span>
            </LoginLink>
          )}
        </Space>
      </div>
    </StyledHeader>
  );
}
