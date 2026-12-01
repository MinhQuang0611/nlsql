import { useEffect, useState } from 'react';
import styled from 'styled-components';
import { Popover } from 'antd';
import UserSwitchOutlined from '@ant-design/icons/UserSwitchOutlined';
import EyeOutlined from '@ant-design/icons/EyeOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import CheckOutlined from '@ant-design/icons/CheckOutlined';
import { Path } from '@/utils/enum';
import { ViewAsUser, getViewAs, scopeText, setViewAs } from '@/utils/viewAs';

// Ô "Xem với quyền của" trên thanh đầu trang — Sudo as user của Looker. Đang đóng vai thì hiện viên hổ phách mang tên
// người đó (thanh đầu trang cũng có vạch hổ phách — HeaderBar), bấm để đổi người, dấu × để thôi.

interface Account extends ViewAsUser {
  id?: string;
  role?: string;
  active?: boolean;
}

const AMBER = {
  ink: '#7a2e0e',
  bg: '#fedf89',
  line: '#fdb022',
  soft: '#fffaeb',
};
const INK = '#1f2329';
const MUTED = '#667085';
const LINE = '#eaecf0';

const Trigger = styled.button`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: transparent;
  color: rgba(255, 255, 255, 0.86);
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.12s ease,
    border-color 0.12s ease;
  &:hover {
    background: rgba(255, 255, 255, 0.06);
    border-color: rgba(255, 255, 255, 0.32);
  }
  &:focus-visible {
    outline: 2px solid ${AMBER.line};
    outline-offset: 2px;
  }
  /* thanh menu quản trị dài: dưới 1600px chỉ còn biểu tượng (tên đầy đủ ở nhãn đọc màn hình + tooltip) */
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

const Pill = styled.div`
  display: inline-flex;
  align-items: center;
  height: 28px;
  border-radius: 999px;
  background: ${AMBER.bg};
  color: ${AMBER.ink};
  font-size: 13px;
  white-space: nowrap;
  max-width: min(460px, 52vw);
  button {
    appearance: none;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 100%;
    padding: 0 6px 0 12px;
    min-width: 0;
    border-radius: 999px 0 0 999px;
  }
  .who:hover {
    background: rgba(255, 255, 255, 0.28);
  }
  .lead {
    font-size: 12px;
    opacity: 0.8;
  }
  .name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scope {
    font-size: 12px;
    opacity: 0.75;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stop {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    margin-right: 1px;
    border-radius: 999px;
    font-size: 11px;
  }
  .stop:hover {
    background: rgba(122, 46, 14, 0.12);
  }
  .stop:focus-visible,
  .who:focus-visible {
    outline: 2px solid ${AMBER.ink};
    outline-offset: -2px;
  }
  @media (max-width: 900px) {
    .lead,
    .scope {
      display: none;
    }
  }
`;

const Panel = styled.div`
  width: 336px;
  max-width: calc(100vw - 32px);
  color: ${INK};
  > header {
    padding: 14px 16px 10px;
    border-bottom: 1px solid ${LINE};
  }
  > header b {
    display: block;
    font-size: 14px;
    font-weight: 600;
  }
  > header p {
    margin: 2px 0 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: ${MUTED};
  }
  .list {
    max-height: min(420px, 60vh);
    overflow-y: auto;
    padding: 6px 0;
  }
  .group {
    padding: 8px 16px 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${MUTED};
  }
  .row {
    appearance: none;
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) 16px;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 16px;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    color: inherit;
    cursor: pointer;
  }
  .row:hover,
  .row:focus-visible {
    background: #f9fafb;
    outline: none;
  }
  .row[aria-current='true'] {
    background: ${AMBER.soft};
  }
  .av {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 999px;
    background: #f2f4f7;
    color: #475467;
    font-size: 11px;
    font-weight: 600;
  }
  .row[aria-current='true'] .av {
    background: ${AMBER.bg};
    color: ${AMBER.ink};
  }
  .n {
    display: block;
    font-size: 13.5px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .m {
    display: block;
    font-size: 12px;
    color: ${MUTED};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .m.none {
    color: #98a2b3;
  }
  .ck {
    color: ${AMBER.ink};
    font-size: 12px;
  }
  > footer {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 16px;
    border-top: 1px solid ${LINE};
    font-size: 13px;
  }
  > footer button,
  > footer a {
    appearance: none;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: #bc2626;
    cursor: pointer;
  }
  > footer button:hover,
  > footer a:hover {
    text-decoration: underline;
  }
  .empty {
    padding: 16px;
    font-size: 13px;
    color: ${MUTED};
  }
`;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

export default function ViewAsMenu() {
  const [current, setCurrent] = useState<ViewAsUser | null>(null);
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<Account[] | null>(null);

  useEffect(() => setCurrent(getViewAs()), []);

  useEffect(() => {
    if (!open || accounts) return;
    fetch('/api/v1/access/users')
      .then((r) => (r.ok ? r.json() : []))
      .then((list: Account[]) =>
        setAccounts(list.filter((a) => a.active !== false)),
      )
      .catch(() => setAccounts([]));
  }, [open, accounts]);

  const choose = (a: Account) => {
    setOpen(false);
    if (a.username === current?.username) return;
    setViewAs(
      {
        username: a.username,
        full_name: a.full_name,
        groups: a.groups,
        attributes: a.attributes,
      },
      // đang ở trang người đó không dùng được thì về Trang chủ, như Looker đưa về trang chủ khi sudo
      window.location.pathname.startsWith('/home') ||
        window.location.pathname.startsWith('/explore') ||
        window.location.pathname.startsWith('/dashboards')
        ? undefined
        : Path.Home,
    );
  };

  const viewers = (accounts || []).filter(
    (a) => a.role === 'viewer' || !a.role,
  );
  const modelers = (accounts || []).filter(
    (a) => a.role && a.role !== 'viewer',
  );

  const row = (a: Account) => {
    const meta = scopeText(a);
    const on = a.username === current?.username;
    return (
      <button
        key={a.username}
        type="button"
        className="row"
        aria-current={on}
        onClick={() => choose(a)}
      >
        <span className="av" aria-hidden>
          {initials(a.full_name || a.username)}
        </span>
        <span>
          <span className="n">{a.full_name || a.username}</span>
          <span className={meta ? 'm' : 'm none'}>
            {meta || 'chưa có nhóm — không vào được chủ đề đã khai quyền'}
          </span>
        </span>
        <span className="ck">{on && <CheckOutlined />}</span>
      </button>
    );
  };

  const panel = (
    <Panel>
      <header>
        <b>Xem với quyền của</b>
        <p>
          Dữ liệu, chủ đề và menu theo đúng quyền của người được chọn — như Sudo
          của Looker. Dùng để thử quyền, không phải đăng nhập.
        </p>
      </header>
      <div className="list">
        {accounts === null && <div className="empty">Đang tải…</div>}
        {accounts && !accounts.length && (
          <div className="empty">Chưa có tài khoản nào.</div>
        )}
        {viewers.length > 0 && <div className="group">Người hỏi</div>}
        {viewers.map(row)}
        {modelers.length > 0 && <div className="group">Làm mô hình</div>}
        {modelers.map(row)}
      </div>
      <footer>
        {current ? (
          <button type="button" onClick={() => setViewAs(null)}>
            Thôi — về quyền quản trị
          </button>
        ) : (
          <a href="/access">Quản lý phân quyền →</a>
        )}
      </footer>
    </Panel>
  );

  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      visible={open}
      onVisibleChange={setOpen}
      content={panel}
      overlayInnerStyle={{ padding: 0, borderRadius: 12, overflow: 'hidden' }}
      overlayClassName="view-as-pop"
      destroyTooltipOnHide
    >
      {current ? (
        <Pill>
          <button
            type="button"
            className="who"
            aria-label={`Đang xem với quyền của ${current.full_name || current.username} — bấm để đổi người`}
          >
            <EyeOutlined />
            <span className="lead">Đang xem với quyền của</span>
            <span className="name">
              {current.full_name || current.username}
            </span>
            {scopeText(current) && (
              <span className="scope">· {scopeText(current)}</span>
            )}
          </button>
          <button
            type="button"
            className="stop"
            aria-label="Thôi xem với quyền này"
            title="Thôi — về quyền quản trị"
            onClick={(e) => {
              e.stopPropagation();
              setViewAs(null);
            }}
          >
            <CloseOutlined />
          </button>
        </Pill>
      ) : (
        <Trigger
          type="button"
          aria-haspopup="dialog"
          title="Xem với quyền của…"
        >
          <UserSwitchOutlined />
          <span className="lb">Xem với quyền của</span>
        </Trigger>
      )}
    </Popover>
  );
}
