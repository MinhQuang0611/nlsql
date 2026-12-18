import { ReactNode, useEffect } from 'react';
import { useRouter } from 'next/router';
import styled from 'styled-components';
import InfoCircleOutlined from '@ant-design/icons/InfoCircleOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import { Shell, TopBar } from '@/components/layouts/AdminShell';
import { T } from '@/components/pages/explore/theme';

// Trang quản trị dạng "một bảng danh sách" (Kho kiến thức, Lịch sử API): thanh trên như Khám phá / Dashboard (tên, tab,
// nút chính), dưới là một tấm bảng trắng trên nền canvas. Thay cho SiderLayout + PageLayout gốc của Wren.
export interface ToolTab {
  href: string;
  label: string;
  active: boolean;
  count?: number;
}

const Body = styled.div`
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 32px;
  .inner {
    max-width: 1320px;
    margin: 0 auto;
    display: grid;
    gap: 14px;
  }
  @media (max-width: 640px) {
    padding: 14px 12px 24px;
  }
`;

// Ghi chú một dòng phía trên bảng: mục này dùng vào đâu.
const Note = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 10px;
  background: #f8f9fa;
  box-shadow: inset 0 0 0 1px ${T.lineSoft};
  font-size: 13px;
  line-height: 1.55;
  color: ${T.text2};
  .anticon {
    margin-top: 3px;
    color: ${T.text3};
  }
  a {
    color: #174ea6;
    font-weight: 500;
  }
  a:hover {
    text-decoration: underline;
  }
`;

/** Tấm bảng: bọc antd Table cho cùng kiểu với bảng trang Khám phá (đầu cột xám nhạt, chữ 13px, số thẳng cột). */
export const Sheet = styled.section`
  background: ${T.panel};
  border-radius: 12px;
  box-shadow:
    0 0 0 1px ${T.line},
    0 1px 2px rgba(32, 33, 36, 0.04);
  overflow: hidden;
  .ant-table {
    font-size: 13px;
    color: ${T.text};
    font-variant-numeric: tabular-nums;
  }
  .ant-table-thead > tr > th {
    background: #f8f9fa;
    border-bottom: 1px solid ${T.line};
    font-size: 12px;
    font-weight: 600;
    color: ${T.text2};
    padding: 10px 16px;
  }
  .ant-table-thead > tr > th::before {
    display: none;
  }
  .ant-table-tbody > tr > td {
    border-bottom: 1px solid ${T.lineSoft};
    padding: 12px 16px;
    vertical-align: top;
  }
  .ant-table-tbody > tr:last-child > td {
    border-bottom: 0;
  }
  .ant-table-tbody > tr.ant-table-row:hover > td {
    background: #fafbfc;
  }
  .ant-table-tbody > tr > td .ant-typography {
    margin-bottom: 0;
    color: ${T.text};
  }
  .ant-pagination {
    margin: 12px 16px !important;
  }
  .ant-table-placeholder:hover > td {
    background: none !important;
  }
`;

const Empty = styled.div`
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 40px 16px 44px;
  text-align: center;
  .ic {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-bottom: 6px;
    border-radius: 12px;
    background: ${T.hover};
    color: ${T.text2};
    font-size: 20px;
  }
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: ${T.text};
  }
  p {
    margin: 0;
    max-width: 440px;
    font-size: 13px;
    line-height: 1.55;
    color: ${T.text2};
  }
  .act {
    margin-top: 10px;
  }
`;

/** Trạng thái trống của bảng: nói bảng này chứa gì và việc đầu tiên nên làm. */
export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Empty>
      <span className="ic">{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action && <div className="act">{action}</div>}
    </Empty>
  );
}

/** Nút chính trên thanh trên — đỏ PTIT, cùng cỡ với nút ở Quy định nghiệp vụ / FAQ. */
export const PrimaryButton = styled.button`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid ${T.brand};
  border-radius: 8px;
  background: ${T.brand};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: #fff;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ${T.ease};
  &:hover {
    background: ${T.brandHover};
    border-color: ${T.brandHover};
  }
  &:active {
    transform: scale(0.98);
  }
  &:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

interface Props {
  icon: ReactNode;
  title: string;
  count?: number;
  tabs?: ToolTab[];
  hint?: string;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

export default function ToolPage({
  icon,
  title,
  count,
  tabs,
  hint,
  note,
  actions,
  children,
}: Props) {
  const router = useRouter();
  // Popup / danh sách thả xuống vẽ ngoài trang — cùng màu chữ với trang quản trị.
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  return (
    <SimpleLayout>
      <Shell className="kb-admin">
        <TopBar>
          <span className="name">
            {icon} {title}
            {typeof count === 'number' && !tabs && (
              <span className="n">{count}</span>
            )}
          </span>
          {tabs && (
            <>
              <span className="slash">/</span>
              <div className="seg" role="tablist" aria-label={title}>
                {tabs.map((t) => (
                  <button
                    key={t.href}
                    type="button"
                    role="tab"
                    aria-selected={t.active}
                    onClick={() => !t.active && router.push(t.href)}
                  >
                    {t.label}
                    {typeof t.count === 'number' && (
                      <span className="n">{t.count}</span>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
          {hint && <span className="hint">{hint}</span>}
          <span className="sp" />
          {actions}
        </TopBar>
        <Body>
          <div className="inner">
            {note && (
              <Note>
                <InfoCircleOutlined />
                <span>{note}</span>
              </Note>
            )}
            {children}
          </div>
        </Body>
      </Shell>
    </SimpleLayout>
  );
}
