import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Button, Input, Modal, Popconfirm, Popover, Spin, message } from 'antd';
import BookOutlined from '@ant-design/icons/BookOutlined';
import SaveOutlined from '@ant-design/icons/SaveOutlined';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import CaretDownOutlined from '@ant-design/icons/CaretDownOutlined';
import { editorName } from '@/components/pages/knowledgeBase/ui';
import { T } from './theme';
import { Query, api } from './types';

// Truy vấn đã lưu — như Look của Looker / truy vấn lưu ở Playground của Cube: đặt tên một truy vấn để mở lại, gửi cho
// người khác. Lưu định nghĩa truy vấn (chủ đề, trường, bộ lọc), không lưu SQL hay số liệu — sửa định nghĩa chỉ tiêu thì
// truy vấn đã lưu tự theo. API /api/v1/saved-queries.
export interface SavedQuery {
  id: number;
  name: string;
  description: string | null;
  query: Query;
  created_by: string | null;
  updated_at: string;
}

const Trigger = styled.button<{ $primary?: boolean }>`
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 1px solid ${T.line};
  border-radius: 999px;
  background: ${T.panel};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: ${T.text};
  cursor: pointer;
  transition:
    background 0.12s ${T.ease},
    border-color 0.12s ${T.ease};
  .n {
    min-width: 18px;
    padding: 0 6px;
    border-radius: 999px;
    background: ${T.hover};
    font-size: 11.5px;
    font-weight: 600;
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  .car {
    font-size: 9px;
    color: ${T.text3};
  }
  &:hover:not(:disabled) {
    background: ${T.hover};
  }
  &:active:not(:disabled) {
    transform: scale(0.97);
  }
  &:disabled {
    color: ${T.text3};
    cursor: not-allowed;
  }
  &:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

const List = styled.div`
  width: 360px;
  max-width: calc(100vw - 32px);
  .hd {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding: 2px 2px 8px;
    font-size: 14px;
    font-weight: 600;
    color: ${T.text};
  }
  .hd span {
    font-size: 12px;
    font-weight: 400;
    color: ${T.text3};
  }
  .items {
    max-height: 360px;
    overflow-y: auto;
    margin: 8px -4px 0;
  }
  .item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px;
    border-radius: 8px;
  }
  .item:hover,
  .item.cur {
    background: ${T.hover};
  }
  .open {
    appearance: none;
    display: grid;
    gap: 2px;
    min-width: 0;
    padding: 8px 10px;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .open:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
    border-radius: 8px;
  }
  .t {
    font-size: 13.5px;
    font-weight: 600;
    color: ${T.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .s {
    font-size: 12px;
    color: ${T.text3};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .del {
    appearance: none;
    width: 30px;
    height: 30px;
    margin-right: 4px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text3};
    cursor: pointer;
    opacity: 0;
    transition:
      opacity 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  .item:hover .del,
  .del:focus-visible {
    opacity: 1;
  }
  .del:hover {
    color: #c5221f;
  }
  .empty {
    padding: 24px 8px;
    text-align: center;
    font-size: 13px;
    color: ${T.text2};
  }
`;

const ago = (iso: string) => {
  const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days < 1)
    return `hôm nay ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`;
  if (days < 2) return 'hôm qua';
  return d.toLocaleDateString('vi-VN');
};

interface Props {
  domain: string;
  query: Query;
  canSave: boolean;
  viewLabel: (q: Query) => string;
  current: SavedQuery | null;
  onOpen: (s: SavedQuery) => void;
  onSaved: (s: SavedQuery | null) => void;
}

export default function SavedQueries({
  domain,
  query,
  canSave,
  viewLabel,
  current,
  onOpen,
  onSaved,
}: Props) {
  const [items, setItems] = useState<SavedQuery[] | null>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<SavedQuery[]>(`/api/v1/saved-queries?domain=${domain}`)
      .then(setItems)
      .catch(() => setItems([]));

  useEffect(() => {
    setItems(null);
    load();
  }, [domain]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (items || []).filter(
      (s) => !n || `${s.name} ${s.description || ''}`.toLowerCase().includes(n),
    );
  }, [items, q]);

  const startSave = () => {
    setName(current?.name || '');
    setDesc(current?.description || '');
    setModal(true);
  };

  const save = async (asNew: boolean) => {
    if (!name.trim()) return message.error('Đặt tên cho truy vấn.');
    setBusy(true);
    try {
      const body = JSON.stringify({
        name: name.trim(),
        description: desc.trim() || null,
        query,
        created_by: editorName(),
      });
      const saved =
        current && !asNew
          ? await api<SavedQuery>(`/api/v1/saved-queries/${current.id}`, {
              method: 'PUT',
              body,
            })
          : await api<SavedQuery>(`/api/v1/saved-queries?domain=${domain}`, {
              method: 'POST',
              body,
            });
      message.success(
        current && !asNew ? 'Đã cập nhật truy vấn.' : 'Đã lưu truy vấn.',
      );
      setModal(false);
      onSaved(saved);
      load();
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s: SavedQuery) => {
    try {
      await api(`/api/v1/saved-queries/${s.id}`, { method: 'DELETE' });
      message.success('Đã xoá truy vấn.');
      if (current?.id === s.id) onSaved(null);
      load();
    } catch (e) {
      message.error(e.message);
    }
  };

  const content = (
    <List>
      <div className="hd">
        Truy vấn đã lưu <span>{items ? `${items.length} truy vấn` : ''}</span>
      </div>
      <Input
        allowClear
        size="small"
        prefix={<SearchOutlined style={{ color: T.text3 }} />}
        placeholder="Tìm theo tên"
        aria-label="Tìm truy vấn đã lưu"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="items" role="list">
        {items === null ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : !shown.length ? (
          <div className="empty">
            {items.length
              ? `Không có truy vấn nào khớp “${q}”.`
              : 'Chưa lưu truy vấn nào. Chọn trường, chạy, rồi bấm Lưu.'}
          </div>
        ) : (
          shown.map((s) => (
            <div
              role="listitem"
              key={s.id}
              className={`item${current?.id === s.id ? ' cur' : ''}`}
            >
              <button
                type="button"
                className="open"
                onClick={() => {
                  setOpen(false);
                  onOpen(s);
                }}
                title={s.description || s.name}
              >
                <span className="t">{s.name}</span>
                <span className="s">
                  {viewLabel(s.query)} · {s.query.metrics.length} chỉ tiêu ·{' '}
                  {s.query.dimensions.length} cột · {ago(s.updated_at)}
                  {s.created_by ? ` · ${s.created_by}` : ''}
                </span>
              </button>
              <Popconfirm
                title={`Xoá “${s.name}”?`}
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={() => remove(s)}
              >
                <button
                  type="button"
                  className="del"
                  aria-label={`Xoá ${s.name}`}
                >
                  <DeleteOutlined />
                </button>
              </Popconfirm>
            </div>
          ))
        )}
      </div>
    </List>
  );

  return (
    <>
      <Popover
        trigger="click"
        placement="bottomRight"
        visible={open}
        onVisibleChange={setOpen}
        content={content}
      >
        <Trigger type="button" aria-haspopup="dialog" aria-expanded={open}>
          <BookOutlined /> Đã lưu
          {!!items?.length && <span className="n">{items.length}</span>}
          <CaretDownOutlined className="car" />
        </Trigger>
      </Popover>
      <Trigger
        type="button"
        onClick={startSave}
        disabled={!canSave}
        title={canSave ? 'Lưu truy vấn này' : 'Chọn ít nhất một trường'}
      >
        <SaveOutlined /> Lưu
      </Trigger>
      <Modal
        title={current ? 'Lưu truy vấn' : 'Lưu truy vấn mới'}
        visible={modal}
        onCancel={() => setModal(false)}
        destroyOnClose
        footer={[
          <Button key="cancel" onClick={() => setModal(false)}>
            Huỷ
          </Button>,
          current && (
            <Button key="new" disabled={busy} onClick={() => save(true)}>
              Lưu thành bản mới
            </Button>
          ),
          <Button
            key="ok"
            type="primary"
            loading={busy}
            onClick={() => save(false)}
          >
            {current ? 'Cập nhật' : 'Lưu'}
          </Button>,
        ]}
      >
        <label
          style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 }}
        >
          Tên
          <Input
            autoFocus
            maxLength={255}
            placeholder="ví dụ: Sinh viên đang học theo trình độ"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onPressEnter={() => save(false)}
          />
        </label>
        <label
          style={{
            display: 'grid',
            gap: 6,
            fontSize: 13,
            fontWeight: 500,
            marginTop: 14,
          }}
        >
          Mô tả (tuỳ chọn)
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 4 }}
            placeholder="Dùng để làm gì, ai hay xem"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
        </label>
        <div style={{ marginTop: 14, fontSize: 12.5, color: T.text2 }}>
          {viewLabel(query)} · {query.metrics.length} chỉ tiêu ·{' '}
          {query.dimensions.length} cột · {query.filters.length} bộ lọc. Lưu
          định nghĩa truy vấn, không lưu số liệu — mở lại luôn ra số mới nhất.
        </div>
      </Modal>
    </>
  );
}
