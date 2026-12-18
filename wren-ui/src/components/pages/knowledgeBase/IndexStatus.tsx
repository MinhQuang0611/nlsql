import { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { Alert, Button, Typography, message } from 'antd';
import SyncOutlined from '@ant-design/icons/SyncOutlined';

const { Text } = Typography;

interface Status {
  db: number;
  indexed: number;
  missing: number;
  stale: number;
}

export interface IndexStatusHandle {
  refresh: () => void;
}

interface Props {
  apiBase: string; // '/api/v1/faq' hoặc '/api/v1/knowledge'
  agentName: string; // tên node đọc kho tìm kiếm, để câu cảnh báo nói rõ hậu quả
  variant?: 'banner' | 'inline'; // inline: một dòng gọn ở chân danh sách (trang Quy định nghiệp vụ)
}

const Dot = ({ ok }: { ok: boolean }) => (
  <span
    aria-hidden
    style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: ok ? '#12b76a' : '#f79009' }}
  />
);

// Postgres là nơi trang lưu; Qdrant là nơi agent tìm. Lệch nhau thì mục đã lưu không có tác dụng.
const IndexStatus = forwardRef<IndexStatusHandle, Props>(function IndexStatus({ apiBase, agentName, variant = 'banner' }, ref) {
  const [status, setStatus] = useState<Status | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/index-status`);
      if (!res.ok) throw new Error(`Lỗi ${res.status}`);
      setStatus(await res.json());
      setError(null);
    } catch (e) {
      setError(`Không đọc được trạng thái kho tìm kiếm: ${e.message}`);
    }
  }, [apiBase]);

  useImperativeHandle(ref, () => ({ refresh }), [refresh]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const sync = async () => {
    setSyncing(true);
    try {
      const res = await fetch(`${apiBase}/reindex`, { method: 'POST' });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.detail || `Lỗi ${res.status}`);
      message.success(`Đã đồng bộ ${body.indexed} mục${body.removed ? `, xoá ${body.removed} mục thừa` : ''}.`);
      await refresh();
    } catch (e) {
      message.error(`Đồng bộ thất bại: ${e.message}`);
    } finally {
      setSyncing(false);
    }
  };

  const button = (
    <Button size="small" icon={<SyncOutlined />} loading={syncing} onClick={sync}>
      Đồng bộ lại kho tìm kiếm
    </Button>
  );

  if (variant === 'inline') {
    const ok = !!status && !status.missing && !status.stale && !error;
    const text = error
      ? 'Không đọc được trạng thái kho tìm kiếm'
      : !status
      ? 'Đang kiểm tra kho tìm kiếm…'
      : ok
      ? `Kho tìm kiếm đã nạp đủ ${status.db} mục`
      : `Kho tìm kiếm mới có ${status.indexed}/${status.db} mục${status.stale ? `, thừa ${status.stale}` : ''}`;
    return (
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}
        title={ok ? undefined : `${agentName} chỉ dùng được các mục đã nạp.`}
      >
        <Dot ok={ok} />
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {text}
        </span>
        <Button size="small" type="link" icon={<SyncOutlined />} loading={syncing} onClick={sync} style={{ padding: 0 }}>
          {ok ? 'Đồng bộ' : 'Đồng bộ lại'}
        </Button>
      </div>
    );
  }
  if (error) return <Alert className="mb-3" type="warning" showIcon message={error} />;
  if (!status) return null;
  if (status.missing || status.stale) {
    return (
      <Alert
        className="mb-3"
        type="warning"
        showIcon
        message={`Kho tìm kiếm mới có ${status.indexed}/${status.db} mục${
          status.stale ? ` và còn ${status.stale} mục đã xoá` : ''
        }. ${agentName} chỉ dùng được các mục đã nạp — bấm Đồng bộ lại để nạp đủ.`}
        action={button}
      />
    );
  }
  return (
    <div className="d-flex align-center mb-3" style={{ gap: 12 }}>
      <Text type="secondary">Kho tìm kiếm đã đồng bộ đủ {status.db} mục.</Text>
      {button}
    </div>
  );
});

export default IndexStatus;
