import { useMemo, useState } from 'react';
import styled from 'styled-components';
import { Dropdown, Input, Menu, Modal, Select, Tooltip, message } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import EllipsisOutlined from '@ant-design/icons/EllipsisOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import CopyOutlined from '@ant-design/icons/CopyOutlined';
import { K, api } from '@/components/pages/knowledgeBase/ui';
import { GroupChip } from './policy';
import {
  Account,
  Avatar,
  ContentTable,
  Head,
  IconButton,
  PrimaryButton,
  ROLE,
  Search,
  StatusTabs,
  Toolbar,
  fromNow,
  initials,
  userColor,
} from './ui';
import { setViewAs } from '@/utils/viewAs';
import { getAuth } from '@/utils/auth';

// Tab "Người dùng" — theo Admin › People của Metabase (PeopleListingApp / PeopleList / PeopleListRow) và cột Vai trò của
// Looker Admin › Users: tìm + nút "Thêm người dùng"; bảng Tên | Tên đăng nhập | Vai trò | Nhóm (sửa ngay tại ô như
// MembershipSelect) | Đăng nhập lần cuối | ⋯ (Sửa, Đặt lại mật khẩu, Xem với quyền này — Sudo của Looker, Tắt người dùng).

const NameCell = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  b {
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .you {
    font-size: 12px;
    font-weight: 500;
    color: ${K.muted};
  }
`;

const Groups = styled.div`
  min-width: 180px;
  .ant-select-selector {
    padding-left: 0 !important;
    min-height: 32px;
  }
  .ant-select-selection-placeholder {
    left: 0 !important;
    color: ${K.faint};
  }
  .ant-select:not(.ant-select-focused):hover .ant-select-selector {
    background: #f2f4f7 !important;
    border-radius: 6px;
  }
`;

const Role = styled.span<{ $strong?: boolean }>`
  font-size: 13.5px;
  font-weight: ${(p) => (p.$strong ? 600 : 400)};
  color: ${(p) => (p.$strong ? K.ink : K.ink2)};
`;

const Hint = styled.span`
  margin-left: 6px;
  font-family: inherit;
  font-size: 12px;
  color: #b54708;
`;

const Form = styled.div`
  display: grid;
  gap: 18px;
  label,
  .block {
    display: grid;
    gap: 6px;
  }
  label > span,
  .block > .lab {
    font-size: 13px;
    font-weight: 700;
    color: ${K.ink};
  }
  small {
    font-size: 12.5px;
    color: ${K.muted};
  }
  .attr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) 32px;
    gap: 8px;
    align-items: center;
  }
  .attr-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) 32px;
    gap: 8px;
    font-size: 12px;
    font-weight: 700;
    color: ${K.muted};
  }
  .add {
    appearance: none;
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 13.5px;
    font-weight: 700;
    color: ${K.brand};
    cursor: pointer;
  }
  .add:hover {
    text-decoration: underline;
  }
`;

const TempPw = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: ${K.alt};
  border: 1px solid ${K.line};
  code {
    flex: 1;
    font-family: ${K.mono};
    font-size: 16px;
    letter-spacing: 0.04em;
    color: ${K.ink};
  }
`;

interface Draft {
  id?: string;
  username: string;
  full_name: string;
  role: string;
  groups: string[];
  attributes: { key: string; value: string }[];
  password: string;
}

const tempPassword = () => {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const a = new Uint32Array(12);
  window.crypto.getRandomValues(a);
  return Array.from(a, (n) => abc[n % abc.length]).join('');
};

interface Props {
  users: Account[] | null;
  groups: string[];
  attrKeys: string[];
  reload: () => void;
}

export default function PeopleTab({ users, groups, attrKeys, reload }: Props) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'active' | 'off'>('active');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [reset, setReset] = useState<{
    user: Account;
    password?: string;
  } | null>(null);
  const me = getAuth()?.user?.username;

  const hasOff = (users || []).some((u) => !u.active);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (users || [])
      .filter((u) => (status === 'active' ? u.active : !u.active))
      .filter(
        (u) =>
          !needle ||
          `${u.full_name} ${u.username}`.toLowerCase().includes(needle),
      );
  }, [users, q, status]);

  const put = async (
    u: Account,
    body: Record<string, unknown>,
    ok?: string,
  ) => {
    try {
      await api(`/api/v1/access/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      if (ok) message.success(ok);
      reload();
    } catch (e) {
      message.error(e.message);
    }
  };

  const open = (u?: Account) =>
    setDraft(
      u
        ? {
            id: u.id,
            username: u.username,
            full_name: u.full_name,
            role: u.role,
            groups: u.groups.slice(),
            attributes: Object.entries(u.attributes || {}).map(([key, v]) => ({
              key,
              value: Array.isArray(v) ? v.join(', ') : String(v),
            })),
            password: '',
          }
        : {
            username: '',
            full_name: '',
            role: 'viewer',
            groups: [],
            attributes: [],
            password: '',
          },
    );

  const save = async () => {
    if (!draft) return;
    if (!draft.full_name.trim()) return message.error('Nhập tên hiển thị.');
    if (!draft.id && !/^[A-Za-z0-9_.-]{2,64}$/.test(draft.username))
      return message.error(
        'Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới.',
      );
    if (draft.password && draft.password.length < 8)
      return message.error('Mật khẩu tạm cần ít nhất 8 ký tự.');
    const attributes: Record<string, string | string[]> = {};
    draft.attributes.forEach(({ key, value }) => {
      const vals = value
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      if (key.trim() && vals.length)
        attributes[key.trim()] = vals.length === 1 ? vals[0] : vals;
    });
    const body = {
      ...(draft.id ? {} : { username: draft.username.trim() }),
      full_name: draft.full_name.trim(),
      role: draft.role,
      groups: draft.groups,
      attributes,
      ...(draft.password ? { password: draft.password } : {}),
    };
    setSaving(true);
    try {
      if (draft.id)
        await api(`/api/v1/access/users/${draft.id}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      else
        await api('/api/v1/access/users', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      message.success(draft.id ? 'Đã lưu.' : 'Đã thêm người dùng.');
      setDraft(null);
      reload();
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const doReset = async () => {
    if (!reset) return;
    const pw = tempPassword();
    try {
      await api(`/api/v1/access/users/${reset.user.id}`, {
        method: 'PUT',
        body: JSON.stringify({ password: pw }),
      });
      setReset({ ...reset, password: pw });
      reload();
    } catch (e) {
      message.error(e.message);
    }
  };

  const menu = (u: Account) => (
    <Menu
      items={[
        { key: 'edit', label: 'Sửa người dùng', onClick: () => open(u) },
        {
          key: 'reset',
          label: 'Đặt lại mật khẩu',
          onClick: () => setReset({ user: u }),
        },
        ...(u.groups.length && u.active
          ? [
              {
                key: 'sudo',
                label: 'Xem với quyền này',
                onClick: () =>
                  setViewAs(
                    {
                      username: u.username,
                      full_name: u.full_name,
                      groups: u.groups,
                      attributes: u.attributes,
                    },
                    '/home',
                  ),
              },
            ]
          : []),
        ...(u.username !== me
          ? [
              { type: 'divider' as const },
              u.active
                ? {
                    key: 'off',
                    label: (
                      <span style={{ color: '#b42318' }}>Tắt người dùng</span>
                    ),
                    onClick: () =>
                      Modal.confirm({
                        title: `Tắt ${u.full_name}?`,
                        content:
                          'Người này không đăng nhập được nữa. Có thể kích hoạt lại bất cứ lúc nào.',
                        okText: 'Tắt',
                        cancelText: 'Huỷ',
                        okButtonProps: { danger: true },
                        onOk: () =>
                          put(u, { active: false }, `Đã tắt ${u.full_name}.`),
                      }),
                  }
                : {
                    key: 'on',
                    label: 'Kích hoạt lại',
                    onClick: () =>
                      put(u, { active: true }, `Đã kích hoạt ${u.full_name}.`),
                  },
            ]
          : []),
      ]}
    />
  );

  return (
    <>
      <Head>
        <h2>Người dùng</h2>
        <p>
          Mỗi người có <b>nhóm</b> — khớp với quyền khai ở tab Quyền dữ liệu —
          và <b>thuộc tính</b> mà bộ lọc dòng đọc qua{' '}
          <code>{'{ securityContext.don_vi }'}</code>.
        </p>
      </Head>
      <Toolbar>
        <Search className="grow">
          <SearchOutlined />
          <input
            value={q}
            placeholder="Tìm người…"
            onChange={(e) => setQ(e.target.value)}
            aria-label="Tìm người"
          />
        </Search>
        <span className="sp" />
        <PrimaryButton type="button" onClick={() => open()}>
          <PlusOutlined /> Thêm người dùng
        </PrimaryButton>
      </Toolbar>
      {hasOff && (
        <StatusTabs role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={status === 'active'}
            onClick={() => setStatus('active')}
          >
            Đang hoạt động
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={status === 'off'}
            onClick={() => setStatus('off')}
          >
            Đã tắt
          </button>
        </StatusTabs>
      )}
      <ContentTable>
        <thead>
          <tr>
            <th>Tên</th>
            <th>Tên đăng nhập</th>
            <th>Vai trò</th>
            <th>Nhóm</th>
            <th>{status === 'active' ? 'Đăng nhập lần cuối' : 'Trạng thái'}</th>
            <th aria-label="Thao tác" />
          </tr>
        </thead>
        <tbody>
          {users === null && (
            <tr>
              <td colSpan={6} className="muted">
                Đang tải…
              </td>
            </tr>
          )}
          {users !== null && !shown.length && (
            <tr>
              <td
                colSpan={6}
                className="muted"
                style={{ textAlign: 'center', padding: '40px 16px' }}
              >
                Không tìm thấy ai.
              </td>
            </tr>
          )}
          {shown.map((u) => (
            <tr key={u.id}>
              <td>
                <NameCell>
                  <Avatar $bg={userColor(u.username)} aria-hidden>
                    {initials(u.full_name || u.username)}
                  </Avatar>
                  <b>{u.full_name || '—'}</b>
                  {u.username === me && <span className="you">(bạn)</span>}
                </NameCell>
              </td>
              <td className="mono">
                {u.username}
                {u.has_password === false && (
                  <Tooltip title="Chưa đăng nhập bằng mật khẩu được — dùng ⋯ › Đặt lại mật khẩu.">
                    <Hint>· chưa có mật khẩu</Hint>
                  </Tooltip>
                )}
              </td>
              <td>
                <Role $strong={u.role === 'admin'}>
                  {ROLE[u.role] || u.role}
                </Role>
              </td>
              <td>
                <Groups>
                  <Select
                    mode="tags"
                    bordered={false}
                    value={u.groups}
                    placeholder="Thêm nhóm"
                    style={{ width: '100%' }}
                    options={groups.map((g) => ({ value: g, label: g }))}
                    tagRender={({ value, closable, onClose }) => (
                      <span style={{ marginRight: 4, display: 'inline-flex' }}>
                        <GroupChip>{String(value)}</GroupChip>
                        {closable && (
                          <button
                            type="button"
                            aria-label={`Bỏ nhóm ${value}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={onClose}
                            style={{
                              border: 0,
                              background: 'none',
                              color: K.faint,
                              cursor: 'pointer',
                              padding: '0 2px',
                            }}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    )}
                    onChange={(g: string[]) => put(u, { groups: g })}
                  />
                </Groups>
              </td>
              <td className="muted">
                {status === 'active'
                  ? fromNow(u.last_login_at) || 'Chưa bao giờ'
                  : 'Đã tắt'}
              </td>
              <td className="right">
                <Dropdown
                  overlay={menu(u)}
                  trigger={['click']}
                  placement="bottomRight"
                >
                  <IconButton
                    type="button"
                    aria-label={`Thao tác với ${u.full_name}`}
                  >
                    <EllipsisOutlined />
                  </IconButton>
                </Dropdown>
              </td>
            </tr>
          ))}
        </tbody>
        {users !== null && (
          <tfoot>
            <tr>
              <td colSpan={6}>{shown.length} người</td>
            </tr>
          </tfoot>
        )}
      </ContentTable>

      <Modal
        visible={!!draft}
        title={draft?.id ? 'Sửa người dùng' : 'Thêm người dùng'}
        onCancel={() => setDraft(null)}
        onOk={save}
        okText={draft?.id ? 'Lưu' : 'Tạo'}
        cancelText="Huỷ"
        confirmLoading={saving}
        width={560}
        destroyOnClose
      >
        {draft && (
          <Form>
            <label>
              <span>Tên hiển thị</span>
              <Input
                value={draft.full_name}
                placeholder="GV khoa CNTT"
                onChange={(e) =>
                  setDraft({ ...draft, full_name: e.target.value })
                }
              />
            </label>
            <label>
              <span>Tên đăng nhập</span>
              <Input
                value={draft.username}
                disabled={!!draft.id}
                placeholder="gv_cntt"
                onChange={(e) =>
                  setDraft({ ...draft, username: e.target.value })
                }
              />
            </label>
            <label>
              <span>Vai trò</span>
              <Select
                value={draft.role}
                onChange={(role) => setDraft({ ...draft, role })}
                options={Object.entries(ROLE).map(([value, l]) => ({
                  value,
                  label: l,
                }))}
              />
              <small>
                Người hỏi chỉ dùng chat, Khám phá, Dashboard và bị giới hạn theo
                nhóm; vai trò khác làm mô hình.
              </small>
            </label>
            <label>
              <span>Nhóm</span>
              <Select
                mode="tags"
                value={draft.groups}
                placeholder="khoa, phong_dao_tao…"
                onChange={(g: string[]) => setDraft({ ...draft, groups: g })}
                options={groups.map((g) => ({ value: g, label: g }))}
              />
            </label>
            <div className="block">
              <span className="lab">Thuộc tính</span>
              {draft.attributes.length > 0 && (
                <div className="attr-head">
                  <span>Tên thuộc tính</span>
                  <span>Giá trị (nhiều giá trị: cách nhau dấu phẩy)</span>
                  <span />
                </div>
              )}
              {draft.attributes.map((a, i) => (
                <div key={i} className="attr">
                  <Input
                    value={a.key}
                    placeholder={attrKeys[0] || 'don_vi'}
                    list="attr-keys"
                    onChange={(e) => {
                      const next = draft.attributes.slice();
                      next[i] = { ...a, key: e.target.value };
                      setDraft({ ...draft, attributes: next });
                    }}
                  />
                  <Input
                    value={a.value}
                    placeholder="KCN1"
                    onChange={(e) => {
                      const next = draft.attributes.slice();
                      next[i] = { ...a, value: e.target.value };
                      setDraft({ ...draft, attributes: next });
                    }}
                  />
                  <IconButton
                    type="button"
                    aria-label="Bỏ thuộc tính"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        attributes: draft.attributes.filter((_, j) => j !== i),
                      })
                    }
                  >
                    <DeleteOutlined />
                  </IconButton>
                </div>
              ))}
              <datalist id="attr-keys">
                {attrKeys.map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
              <button
                type="button"
                className="add"
                onClick={() =>
                  setDraft({
                    ...draft,
                    attributes: [...draft.attributes, { key: '', value: '' }],
                  })
                }
              >
                <PlusOutlined /> Thêm thuộc tính
              </button>
            </div>
            {!draft.id && (
              <label>
                <span>Mật khẩu tạm</span>
                <Input.Password
                  value={draft.password}
                  autoComplete="new-password"
                  placeholder="Ít nhất 8 ký tự — để trống nếu chưa cần đăng nhập"
                  onChange={(e) =>
                    setDraft({ ...draft, password: e.target.value })
                  }
                />
                <small>
                  Người này phải đặt mật khẩu mới ở lần đăng nhập đầu.
                </small>
              </label>
            )}
          </Form>
        )}
      </Modal>

      <Modal
        visible={!!reset}
        title={
          reset?.password
            ? 'Mật khẩu tạm'
            : `Đặt lại mật khẩu cho ${reset?.user.full_name}?`
        }
        onCancel={() => setReset(null)}
        onOk={reset?.password ? () => setReset(null) : doReset}
        okText={reset?.password ? 'Xong' : 'Đặt lại'}
        cancelText="Huỷ"
        cancelButtonProps={
          reset?.password ? { style: { display: 'none' } } : undefined
        }
        width={460}
        destroyOnClose
      >
        {reset?.password ? (
          <>
            Gửi mật khẩu tạm này cho <b>{reset.user.full_name}</b>. Lần đăng
            nhập tới, họ phải đặt mật khẩu mới.
            <TempPw>
              <code>{reset.password}</code>
              <IconButton
                type="button"
                aria-label="Chép mật khẩu"
                onClick={() => {
                  navigator.clipboard?.writeText(reset.password || '');
                  message.success('Đã chép.');
                }}
              >
                <CopyOutlined />
              </IconButton>
            </TempPw>
          </>
        ) : (
          'Hệ thống tạo một mật khẩu tạm mới; mật khẩu cũ không dùng được nữa.'
        )}
      </Modal>
    </>
  );
}
