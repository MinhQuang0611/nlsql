import { useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Popover, message } from 'antd';
import LogoutOutlined from '@ant-design/icons/LogoutOutlined';
import KeyOutlined from '@ant-design/icons/KeyOutlined';
import { AuthUser, ROLE_LABEL, logout } from '@/utils/auth';
import { scopeText } from '@/utils/viewAs';

// Tài khoản đang đăng nhập — góc phải thanh đầu trang: tên, vai trò, phạm vi dữ liệu; đổi mật khẩu, đăng xuất.

const INK = '#1f2329';
const MUTED = '#667085';
const LINE = '#eaecf0';

const Trigger = styled.button`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 10px 0 2px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: transparent;
  color: rgba(255, 255, 255, 0.9);
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  &:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  &:focus-visible {
    outline: 2px solid #fdb022;
    outline-offset: 2px;
  }
  .av {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.92);
    color: #9b1c1c;
    font-size: 10.5px;
    font-weight: 700;
  }
  @media (max-width: 1599px) {
    padding-right: 2px;
    .nm {
      display: none;
    }
  }
`;

const Panel = styled.div`
  width: 280px;
  color: ${INK};
  header {
    padding: 14px 16px 12px;
    border-bottom: 1px solid ${LINE};
  }
  header b {
    display: block;
    font-size: 14px;
    font-weight: 600;
  }
  header .u {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    color: ${MUTED};
  }
  header .r {
    margin-top: 8px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
    color: ${MUTED};
  }
  header .role {
    color: ${INK};
    background: #f2f4f7;
    border-radius: 4px;
    padding: 0 6px;
    line-height: 18px;
  }
  .act {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 9px 16px;
    border: 0;
    background: none;
    font: inherit;
    font-size: 13.5px;
    color: ${INK};
    text-align: left;
    cursor: pointer;
  }
  .act:hover,
  .act:focus-visible {
    background: #f9fafb;
    outline: none;
  }
  .act.out {
    color: #b42318;
  }
  .acts {
    padding: 4px 0;
  }
`;

const Form = styled.div`
  display: grid;
  gap: 14px;
  label {
    display: grid;
    gap: 6px;
    font-size: 13px;
    font-weight: 500;
    color: #475467;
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

export default function AccountMenu({ user }: { user: AuthUser }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState<{ old: string; a: string; b: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const scope = scopeText(user);

  const savePw = async () => {
    if (!pw) return;
    if (pw.a.length < 8)
      return message.error('Mật khẩu mới cần ít nhất 8 ký tự.');
    if (pw.a !== pw.b)
      return message.error('Hai lần nhập mật khẩu mới chưa khớp.');
    setBusy(true);
    try {
      const res = await fetch('/api/v1/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: pw.old, new_password: pw.a }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.detail || `Lỗi ${res.status}`);
      message.success('Đã đổi mật khẩu.');
      setPw(null);
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const panel = (
    <Panel>
      <header>
        <b>{user.full_name || user.username}</b>
        <span className="u">{user.username}</span>
        <div className="r">
          <span className="role">{ROLE_LABEL[user.role] || user.role}</span>
          {user.role === 'viewer' && <span>{scope || 'chưa có nhóm'}</span>}
          {user.role !== 'viewer' && <span>dữ liệu không giới hạn</span>}
        </div>
      </header>
      <div className="acts">
        <button
          type="button"
          className="act"
          onClick={() => {
            setOpen(false);
            setPw({ old: '', a: '', b: '' });
          }}
        >
          <KeyOutlined /> Đổi mật khẩu
        </button>
        <button type="button" className="act out" onClick={logout}>
          <LogoutOutlined /> Đăng xuất
        </button>
      </div>
    </Panel>
  );

  return (
    <>
      <Popover
        trigger="click"
        placement="bottomRight"
        visible={open}
        onVisibleChange={setOpen}
        content={panel}
        overlayInnerStyle={{ padding: 0, borderRadius: 12, overflow: 'hidden' }}
      >
        <Trigger
          type="button"
          aria-label={`Tài khoản: ${user.full_name || user.username}`}
        >
          <span className="av" aria-hidden>
            {initials(user.full_name || user.username)}
          </span>
          <span className="nm">{user.full_name || user.username}</span>
        </Trigger>
      </Popover>
      <Modal
        visible={!!pw}
        title="Đổi mật khẩu"
        okText="Lưu"
        cancelText="Huỷ"
        confirmLoading={busy}
        onOk={savePw}
        onCancel={() => setPw(null)}
        destroyOnClose
        width={420}
      >
        {pw && (
          <Form>
            <label>
              Mật khẩu hiện tại
              <Input.Password
                autoComplete="current-password"
                value={pw.old}
                onChange={(e) => setPw({ ...pw, old: e.target.value })}
              />
            </label>
            <label>
              Mật khẩu mới
              <Input.Password
                autoComplete="new-password"
                value={pw.a}
                onChange={(e) => setPw({ ...pw, a: e.target.value })}
              />
            </label>
            <label>
              Nhập lại mật khẩu mới
              <Input.Password
                autoComplete="new-password"
                value={pw.b}
                onChange={(e) => setPw({ ...pw, b: e.target.value })}
              />
            </label>
          </Form>
        )}
      </Modal>
    </>
  );
}
