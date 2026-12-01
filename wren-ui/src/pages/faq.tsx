import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Popconfirm, Spin, message } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import QuestionCircleOutlined from '@ant-design/icons/QuestionCircleOutlined';
import ExperimentOutlined from '@ant-design/icons/ExperimentOutlined';
import MessageOutlined from '@ant-design/icons/MessageOutlined';
import CheckCircleFilled from '@ant-design/icons/CheckCircleFilled';
import ArrowRightOutlined from '@ant-design/icons/ArrowRightOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import { Shell, TopBar } from '@/components/layouts/AdminShell';
import IndexStatus, {
  IndexStatusHandle,
} from '@/components/pages/knowledgeBase/IndexStatus';
import {
  Blank,
  Body,
  Btn,
  Callout,
  DetailHead,
  Field,
  K,
  Pane,
  Panel,
  SaveBar,
  Section,
  Sheet,
  Split,
  api,
  fold,
  formatTime,
} from '@/components/pages/knowledgeBase/ui';

// FAQ của node faq (node đầu tiên của luồng chat): câu hỏi đủ giống một mục ở đây thì trả lời luôn bằng câu soạn sẵn,
// không chạy SQL. API /api/v1/faq (bảng FAQ + Qdrant faq_collection). Bố cục như tab Quy định chữ: danh sách bên trái,
// chi tiết sửa tại chỗ bên phải, ô thử câu hỏi ngay cạnh — thanh độ giống có vạch ngưỡng để thấy câu nào sẽ trúng.
interface Faq {
  id: string;
  cau_hoi: string;
  cau_tra_loi: string;
  updated_at: string;
}

interface Hit {
  id: string;
  cau_hoi: string;
  score: number;
  answered: boolean;
}

type Draft = { id?: string; cau_hoi: string; cau_tra_loi: string };

const BASE = '/api/v1/faq';
const oneLine = (text: string) => (text || '').replace(/\s*\n+\s*/g, ' · ');

const Answer = styled.div`
  font-size: 14.5px;
  line-height: 1.7;
  color: ${K.ink};
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

// Câu hỏi như người dùng sẽ gõ — hiện như một bong bóng chat để nhắc "viết như người hỏi".
const Asked = styled.div`
  display: inline-flex;
  align-items: flex-start;
  gap: 10px;
  max-width: 100%;
  padding: 10px 14px;
  border-radius: 14px 14px 14px 4px;
  background: #f2f4f7;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.5;
  color: ${K.ink};
  .anticon {
    margin-top: 4px;
    color: ${K.muted};
  }
`;

const Count = styled.div`
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 12.5px;
  color: ${K.muted};
`;

// Thước độ giống: thanh điểm 0–1 với vạch ngưỡng; câu được trả lời tô xanh, vượt ngưỡng nhưng đứng sau tô xanh dương.
const Meter = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin-top: 12px;
  .verdict {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 10px;
    font-size: 13.5px;
    line-height: 1.5;
  }
  .verdict.hit {
    background: ${K.okSoft};
    color: ${K.ok};
    border: 1px solid #abefc6;
  }
  .verdict.miss {
    background: #f9fafb;
    color: ${K.ink2};
    border: 1px solid ${K.line};
  }
  .verdict .anticon {
    margin-top: 3px;
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }
  li {
    min-width: 0;
  }
  li button {
    appearance: none;
    display: block;
    width: 100%;
    border: 0;
    background: transparent;
    padding: 8px 6px;
    border-radius: 8px;
    font: inherit;
    text-align: left;
    color: ${K.ink};
    cursor: pointer;
  }
  li button:hover {
    background: #f2f4f7;
  }
  li button:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: -2px;
  }
  li.self button {
    background: ${K.brandSoft};
  }
  .q {
    display: block;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 42px;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
  }
  .track {
    position: relative;
    height: 6px;
    border-radius: 3px;
    background: #f2f4f7;
  }
  .track b {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 3px;
    background: #d0d5dd;
  }
  .track b.over {
    background: ${K.blue};
  }
  .track b.win {
    background: #12b76a;
  }
  .track i {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    margin-left: -1px;
    border-radius: 1px;
    background: ${K.ink};
  }
  .score {
    font-size: 12px;
    font-weight: 600;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: ${K.ink2};
  }
  .legend {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    color: ${K.muted};
    font-variant-numeric: tabular-nums;
  }
  .legend span:nth-child(2) {
    font-weight: 600;
    color: ${K.ink};
  }
`;

export default function FaqPage() {
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [probe, setProbe] = useState('');
  const [result, setResult] = useState<{
    threshold: number;
    hits: Hit[];
  } | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const statusRef = useRef<IndexStatusHandle>(null);

  // Popup / danh sách thả xuống vẽ ngoài trang — cùng màu chữ với trang quản trị.
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api<Faq[]>(BASE);
      setFaqs(list);
      return list;
    } catch (e) {
      setError(e.message);
      return [] as Faq[];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => {
    const needle = fold(q);
    return needle
      ? faqs.filter((f) =>
          fold(`${f.cau_hoi} ${f.cau_tra_loi}`).includes(needle),
        )
      : faqs;
  }, [faqs, q]);

  // Luôn có một mục đang xem khi danh sách không rỗng (trừ lúc đang thêm mới).
  useEffect(() => {
    if (draft && !draft.id) return;
    if (!shown.length) return;
    if (!selected || !shown.some((f) => f.id === selected))
      setSelected(shown[0].id);
  }, [shown, selected, draft]);

  const current = faqs.find((f) => f.id === selected) || null;
  const adding = !!draft && !draft.id;
  const dirty =
    !!draft &&
    (draft.id
      ? !!current &&
        (draft.cau_hoi !== current.cau_hoi ||
          draft.cau_tra_loi !== current.cau_tra_loi)
      : !!(draft.cau_hoi.trim() || draft.cau_tra_loi.trim()));

  const guard = (go: () => void) => {
    if (!dirty) return go();
    Modal.confirm({
      title: 'Bỏ thay đổi chưa lưu?',
      content: 'Câu hỏi đang sửa có thay đổi chưa lưu.',
      okText: 'Bỏ thay đổi',
      cancelText: 'Ở lại',
      okButtonProps: { danger: true },
      onOk: go,
    });
  };

  const pick = (id: string) =>
    guard(() => {
      setDraft(null);
      setSelected(id);
    });

  const startNew = () =>
    guard(() => {
      setDraft({ cau_hoi: '', cau_tra_loi: '' });
      setSelected(null);
    });

  const startEdit = () =>
    current &&
    setDraft({
      id: current.id,
      cau_hoi: current.cau_hoi,
      cau_tra_loi: current.cau_tra_loi,
    });

  const cancel = () => {
    setDraft(null);
    if (!selected && shown.length) setSelected(shown[0].id);
  };

  const afterChange = async () => {
    const list = await load();
    statusRef.current?.refresh();
    return list;
  };

  const save = async () => {
    if (!draft) return;
    const body = {
      cau_hoi: draft.cau_hoi.trim(),
      cau_tra_loi: draft.cau_tra_loi.trim(),
    };
    if (!body.cau_hoi) return message.error('Nhập câu hỏi.');
    if (body.cau_hoi.length > 500)
      return message.error('Câu hỏi tối đa 500 ký tự.');
    if (!body.cau_tra_loi) return message.error('Nhập câu trả lời.');
    setSaving(true);
    try {
      const saved = draft.id
        ? await api<Faq>(`${BASE}/${draft.id}`, {
            method: 'PUT',
            body: JSON.stringify(body),
          })
        : await api<Faq>(BASE, { method: 'POST', body: JSON.stringify(body) });
      message.success(draft.id ? 'Đã lưu câu hỏi.' : 'Đã thêm câu hỏi.');
      setDraft(null);
      await afterChange();
      setSelected(saved.id);
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!current) return;
    try {
      await api(`${BASE}/${current.id}`, { method: 'DELETE' });
      message.success('Đã xoá câu hỏi.');
      setSelected(null);
      await afterChange();
    } catch (e) {
      message.error(e.message);
    }
  };

  const runProbe = async (text: string) => {
    const query = text.trim();
    if (!query) return;
    setProbe(query);
    setProbing(true);
    setProbeError(null);
    try {
      setResult(await api(`${BASE}/test?q=${encodeURIComponent(query)}`));
    } catch (e) {
      setResult(null);
      setProbeError(e.message);
    } finally {
      setProbing(false);
    }
  };

  const view = draft || current;
  const answered = result?.hits.find((h) => h.answered);
  const pct = (v: number) =>
    `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;

  const pane = (
    <Pane aria-label="Danh sách câu hỏi thường gặp">
      <div className="top">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: K.faint }} />}
          placeholder="Tìm câu hỏi hoặc câu trả lời"
          aria-label="Tìm câu hỏi"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="list">
        {loading && !faqs.length ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : error ? (
          <div className="empty">{error}</div>
        ) : (
          <>
            {adding && (
              <button type="button" className="item" aria-current>
                <span className="ic">
                  <PlusOutlined />
                </span>
                <span className="body">
                  <span className={`t${draft.cau_hoi ? '' : ' new'}`}>
                    {draft.cau_hoi || 'Câu hỏi mới'}
                  </span>
                  <span className="s">Chưa lưu</span>
                </span>
                <span />
              </button>
            )}
            {!shown.length && !adding && (
              <div className="empty">
                {q
                  ? `Không có câu nào khớp “${q}”.`
                  : 'Chưa có câu hỏi nào — bấm + để thêm.'}
              </div>
            )}
            {shown.map((f) => (
              <button
                type="button"
                key={f.id}
                className="item"
                aria-current={!adding && f.id === selected}
                onClick={() => pick(f.id)}
              >
                <span className="ic">
                  <MessageOutlined />
                </span>
                <span className="body">
                  <span className="t">{f.cau_hoi}</span>
                  <span className="s">{oneLine(f.cau_tra_loi)}</span>
                </span>
                <span />
              </button>
            ))}
          </>
        )}
      </div>
      <div className="foot">
        <IndexStatus
          ref={statusRef}
          apiBase={BASE}
          agentName="Node FAQ"
          variant="inline"
        />
      </div>
    </Pane>
  );

  const tester = (
    <Panel aria-labelledby="faq-probe">
      <h3 id="faq-probe">
        <ExperimentOutlined /> Thử câu hỏi
      </h3>
      <div className="foot" style={{ marginTop: 4 }}>
        Gõ câu như người dùng sẽ hỏi. Câu đầu tiên vượt vạch ngưỡng được trả lời
        bằng FAQ; còn lại đi tiếp vào luồng truy vấn dữ liệu.
      </div>
      <div style={{ marginTop: 12 }}>
        <Input.Search
          placeholder="ví dụ: Giám đốc học viện là ai?"
          aria-label="Câu hỏi thử"
          enterButton="Thử"
          loading={probing}
          value={probe}
          onChange={(e) => setProbe(e.target.value)}
          onSearch={runProbe}
        />
      </div>
      {current && !draft && (
        <button
          type="button"
          onClick={() => runProbe(current.cau_hoi)}
          style={{
            appearance: 'none',
            border: 0,
            background: 'none',
            padding: 0,
            marginTop: 8,
            font: 'inherit',
            fontSize: 12.5,
            color: K.blue,
            cursor: 'pointer',
          }}
        >
          Thử bằng chính câu hỏi đang xem
        </button>
      )}
      {probeError && (
        <Callout $tone="red" style={{ marginTop: 12 }}>
          <WarningOutlined />
          <span>{probeError}</span>
        </Callout>
      )}
      {result && !probeError && (
        <Meter aria-live="polite">
          <div className={`verdict ${answered ? 'hit' : 'miss'}`}>
            {answered ? <CheckCircleFilled /> : <ArrowRightOutlined />}
            <span>
              {answered
                ? `Trả lời ngay bằng “${answered.cau_hoi}”`
                : result.hits.length
                  ? 'Không trúng FAQ nào — câu hỏi đi tiếp vào luồng truy vấn dữ liệu.'
                  : 'Kho tìm kiếm chưa có FAQ nào — bấm Đồng bộ ở chân danh sách.'}
            </span>
          </div>
          {result.hits.length > 0 && (
            <>
              <ol aria-label="FAQ gần nhất">
                {result.hits.map((h) => {
                  const over = h.score >= result.threshold;
                  return (
                    <li
                      key={h.id}
                      className={
                        h.id === selected && !draft ? 'self' : undefined
                      }
                    >
                      <button
                        type="button"
                        title={h.cau_hoi}
                        onClick={() =>
                          faqs.some((f) => f.id === h.id) && pick(h.id)
                        }
                      >
                        <span className="q">{h.cau_hoi}</span>
                        <span className="row">
                          <span
                            className="track"
                            role="meter"
                            aria-valuemin={0}
                            aria-valuemax={1}
                            aria-valuenow={h.score}
                            aria-label={`Độ giống ${h.score}`}
                          >
                            <b
                              className={
                                h.answered ? 'win' : over ? 'over' : undefined
                              }
                              style={{ width: pct(h.score) }}
                            />
                            <i style={{ left: pct(result.threshold) }} />
                          </span>
                          <span className="score">
                            {h.score.toLocaleString('vi-VN', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              <div className="legend" aria-hidden>
                <span>0</span>
                <span>
                  ngưỡng{' '}
                  {result.threshold.toLocaleString('vi-VN', {
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span>1</span>
              </div>
            </>
          )}
        </Meter>
      )}
    </Panel>
  );

  let detail: React.ReactNode;
  if (!view) {
    detail = (
      <Blank>
        <div>
          <h3>{loading ? 'Đang tải…' : 'Chưa chọn câu hỏi'}</h3>
          {!loading && 'Chọn một câu bên trái hoặc thêm câu mới.'}
        </div>
      </Blank>
    );
  } else {
    detail = (
      <>
        <DetailHead>
          <div className="grow">
            <div className="kb-detail__title">
              {draft
                ? draft.id
                  ? 'Sửa câu hỏi'
                  : 'Thêm câu hỏi'
                : current?.cau_hoi}
            </div>
            <div className="kb-detail__meta">
              {draft
                ? 'Lưu xong, câu hỏi được nạp vào kho tìm kiếm để chatbot dùng.'
                : `Cập nhật ${formatTime(current?.updated_at)} · trả lời ngay, không truy vấn dữ liệu`}
            </div>
          </div>
          {!draft && current && (
            <div className="actions">
              <Btn onClick={startEdit}>
                <EditOutlined /> Sửa
              </Btn>
              <Popconfirm
                title="Xoá câu hỏi này?"
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={remove}
              >
                <Btn $kind="danger" aria-label="Xoá câu hỏi">
                  <DeleteOutlined /> Xoá
                </Btn>
              </Popconfirm>
            </div>
          )}
        </DetailHead>
        <Body>
          <Sheet>
            <Section aria-labelledby="faq-q">
              <header>
                <h3 id="faq-q">Người dùng hỏi</h3>
                <p>
                  Viết như người dùng sẽ gõ — chatbot so độ giống với câu này.
                </p>
              </header>
              {draft ? (
                <Field>
                  <Input
                    autoFocus
                    aria-label="Câu hỏi"
                    placeholder="ví dụ: Giám đốc học viện hiện nay là ai?"
                    maxLength={500}
                    value={draft.cau_hoi}
                    onChange={(e) =>
                      setDraft({ ...draft, cau_hoi: e.target.value })
                    }
                  />
                  <small>{draft.cau_hoi.length}/500 ký tự</small>
                </Field>
              ) : (
                <Asked>
                  <MessageOutlined />
                  <span>{current?.cau_hoi}</span>
                </Asked>
              )}
            </Section>
            <Section aria-labelledby="faq-a">
              <header>
                <h3 id="faq-a">Chatbot trả lời</h3>
                <p>
                  Gửi nguyên văn cho người hỏi — hợp với thông tin cố định: địa
                  chỉ, website, ban giám đốc, quy chế.
                </p>
              </header>
              {draft ? (
                <>
                  <Input.TextArea
                    aria-label="Câu trả lời"
                    autoSize={{ minRows: 8, maxRows: 24 }}
                    placeholder="ví dụ: Giám đốc Học viện hiện nay là PGS.TS. …"
                    value={draft.cau_tra_loi}
                    onChange={(e) =>
                      setDraft({ ...draft, cau_tra_loi: e.target.value })
                    }
                  />
                  <Count>
                    <span>
                      Xuống dòng được giữ nguyên khi hiện cho người hỏi.
                    </span>
                    <span>
                      {draft.cau_tra_loi.length.toLocaleString('vi-VN')} ký tự
                    </span>
                  </Count>
                </>
              ) : (
                <Answer>{current?.cau_tra_loi}</Answer>
              )}
            </Section>
            {draft && (
              <SaveBar>
                <span className="note">
                  {dirty ? 'Có thay đổi chưa lưu' : 'Chưa có thay đổi'}
                </span>
                <Btn onClick={cancel}>Huỷ</Btn>
                <Btn $kind="primary" onClick={save} disabled={saving || !dirty}>
                  {saving
                    ? 'Đang lưu…'
                    : draft.id
                      ? 'Lưu thay đổi'
                      : 'Thêm câu hỏi'}
                </Btn>
              </SaveBar>
            )}
          </Sheet>
          <div>{tester}</div>
        </Body>
      </>
    );
  }

  return (
    <SimpleLayout>
      <Shell className="kb-admin">
        <TopBar>
          <span className="name">
            <QuestionCircleOutlined /> Câu hỏi thường gặp
            <span className="n" aria-label={`${faqs.length} câu`}>
              {faqs.length}
            </span>
          </span>
          <span className="hint">
            Câu hỏi giống một mục ở đây được trả lời ngay bằng câu soạn sẵn —
            không truy vấn dữ liệu
          </span>
          <span className="sp" />
          <Btn $kind="primary" onClick={startNew}>
            <PlusOutlined /> Thêm câu hỏi
          </Btn>
        </TopBar>
        <Split>
          {pane}
          <div style={{ minWidth: 0 }}>{detail}</div>
        </Split>
      </Shell>
    </SimpleLayout>
  );
}
