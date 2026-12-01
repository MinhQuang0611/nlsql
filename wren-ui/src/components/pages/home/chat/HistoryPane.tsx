import { useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Popconfirm, Tooltip } from 'antd';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import SettingOutlined from '@ant-design/icons/SettingOutlined';
import MenuFoldOutlined from '@ant-design/icons/MenuFoldOutlined';
import { T } from '@/components/pages/explore/theme';

// Cột lịch sử cuộc hỏi (lưu ở localStorage của trình duyệt): nhóm theo ngày, tìm theo tiêu đề, xoá từng cuộc.
export interface SessionItem {
  id: string;
  title: string;
  updatedAt: number;
}

const Pane = styled.nav`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: ${T.panel};
  .top {
    display: grid;
    gap: 10px;
    padding: 12px 12px 10px;
  }
  .head {
    display: flex;
    gap: 6px;
  }
  .new {
    flex: 1;
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 12px;
    border: 0;
    border-radius: 10px;
    background: ${T.panel};
    box-shadow:
      0 0 0 1px ${T.line},
      0 1px 2px rgba(32, 33, 36, 0.05);
    font: inherit;
    font-size: 14px;
    font-weight: 500;
    color: ${T.text};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .new .anticon {
    color: ${T.brand};
  }
  .new:hover {
    background: ${T.hover};
  }
  .ic {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border: 0;
    border-radius: 10px;
    background: none;
    color: ${T.text2};
    cursor: pointer;
  }
  .ic:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .new:focus-visible,
  .ic:focus-visible,
  .item:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 12px;
  }
  .grp {
    padding: 14px 8px 4px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: ${T.text3};
  }
  .row {
    position: relative;
  }
  .item {
    appearance: none;
    display: block;
    width: 100%;
    padding: 8px 34px 8px 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: 13.5px;
    line-height: 1.4;
    text-align: left;
    color: ${T.text};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .item:hover {
    background: ${T.hover};
  }
  .item[aria-current='true'] {
    background: #fdf0ef;
    font-weight: 600;
  }
  .del {
    position: absolute;
    top: 50%;
    right: 4px;
    transform: translateY(-50%);
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text3};
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s ${T.ease};
  }
  .row:hover .del,
  .del:focus-visible,
  .item[aria-current='true'] + .del {
    opacity: 1;
  }
  .del:hover {
    color: #b42318;
    background: #fef3f2;
  }
  .empty {
    padding: 28px 16px;
    font-size: 13px;
    line-height: 1.55;
    color: ${T.text3};
    text-align: center;
  }
  .foot {
    border-top: 1px solid ${T.lineSoft};
    padding: 8px;
  }
  .foot button {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: 13.5px;
    color: ${T.text2};
    cursor: pointer;
  }
  .foot button:hover {
    background: ${T.hover};
    color: ${T.text};
  }
`;

const DAY = 86400000;

function groupOf(ts: number, now: Date): string {
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  if (ts >= start) return 'Hôm nay';
  if (ts >= start - DAY) return 'Hôm qua';
  if (ts >= start - 7 * DAY) return '7 ngày qua';
  if (ts >= start - 30 * DAY) return '30 ngày qua';
  return 'Cũ hơn';
}

const fold = (t: string) =>
  (t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

interface Props {
  sessions: SessionItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onSettings: () => void;
  onCollapse?: () => void;
}

export default function HistoryPane({
  sessions,
  activeId,
  onSelect,
  onNew,
  onDelete,
  onSettings,
  onCollapse,
}: Props) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const now = new Date();
    const needle = fold(q.trim());
    const out: { name: string; items: SessionItem[] }[] = [];
    sessions
      .filter((s) => !needle || fold(s.title).includes(needle))
      .forEach((s) => {
        const name = groupOf(s.updatedAt, now);
        const g = out.find((x) => x.name === name);
        if (g) g.items.push(s);
        else out.push({ name, items: [s] });
      });
    return out;
  }, [sessions, q]);

  return (
    <Pane aria-label="Lịch sử cuộc hỏi">
      <div className="top">
        <div className="head">
          <button type="button" className="new" onClick={onNew}>
            <PlusOutlined /> Cuộc hỏi mới
          </button>
          {onCollapse && (
            <Tooltip title="Ẩn lịch sử">
              <button
                type="button"
                className="ic"
                aria-label="Ẩn lịch sử"
                onClick={onCollapse}
              >
                <MenuFoldOutlined />
              </button>
            </Tooltip>
          )}
        </div>
        {sessions.length > 4 && (
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: T.text3 }} />}
            placeholder="Tìm cuộc hỏi"
            aria-label="Tìm cuộc hỏi"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ height: 32, borderRadius: 8 }}
          />
        )}
      </div>
      <div className="list">
        {!sessions.length && (
          <div className="empty">
            Chưa có cuộc hỏi nào.
            <br />
            Câu hỏi bạn gửi sẽ được lưu ở đây, trên trình duyệt này.
          </div>
        )}
        {!!sessions.length && !groups.length && (
          <div className="empty">Không có cuộc hỏi nào khớp “{q}”.</div>
        )}
        {groups.map((g) => (
          <div key={g.name} role="group" aria-label={g.name}>
            <div className="grp">{g.name}</div>
            {g.items.map((s) => (
              <div key={s.id} className="row">
                <button
                  type="button"
                  className="item"
                  aria-current={s.id === activeId}
                  title={s.title}
                  onClick={() => onSelect(s.id)}
                >
                  {s.title}
                </button>
                <Popconfirm
                  title="Xoá cuộc hỏi này?"
                  okText="Xoá"
                  cancelText="Huỷ"
                  okButtonProps={{ danger: true }}
                  placement="right"
                  onConfirm={() => onDelete(s.id)}
                >
                  <button
                    type="button"
                    className="del"
                    aria-label={`Xoá cuộc hỏi ${s.title}`}
                  >
                    <DeleteOutlined />
                  </button>
                </Popconfirm>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="foot">
        <button type="button" onClick={onSettings}>
          <SettingOutlined /> Cài đặt
        </button>
      </div>
    </Pane>
  );
}
