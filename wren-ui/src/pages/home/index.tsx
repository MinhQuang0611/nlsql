import { useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Checkbox, Drawer, Input, Modal, message } from 'antd';
import MenuUnfoldOutlined from '@ant-design/icons/MenuUnfoldOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import Settings from '@/components/settings';
import useModalAction from '@/hooks/useModalAction';
import { Logo } from '@/components/Logo';
import { T } from '@/components/pages/explore/theme';
import AnswerBlock, {
  ChatMessage,
} from '@/components/pages/home/chat/AnswerBlock';
import Composer from '@/components/pages/home/chat/Composer';
import HistoryPane, {
  SessionItem,
} from '@/components/pages/home/chat/HistoryPane';
import Welcome from '@/components/pages/home/chat/Welcome';

// Trang chủ = trò chuyện với chatbot dữ liệu. Bố cục: cột lịch sử bên trái (màn hẹp thì thành ngăn kéo), cột đọc ở giữa
// rộng tối đa 760px, ô hỏi dính đáy. Lịch sử lưu ở localStorage (chat_sessions) như trước; thanh bên cũ (HistorySidebar)
// nghe sự kiện chat_sessions_updated nên vẫn dùng chung được.
const STORAGE_KEY = 'chat_sessions';
const PANE_KEY = 'chat_history_hidden';
const STT_ENDPOINT = 'https://zenify-stt.ript.vn/api/v1/stt/zipformer';

type Sessions = Record<
  string,
  { id: string; title: string; messages: ChatMessage[]; updatedAt: number }
>;

const loadSessions = (): Sessions => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
};

const saveSessions = (sessions: Sessions) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    message.warning('Không lưu được lịch sử trên trình duyệt này.');
  }
  window.dispatchEvent(new Event('chat_sessions_updated'));
};

const App = styled.div<{ $pane: boolean }>`
  display: grid;
  grid-template-columns: ${(p) =>
    p.$pane ? '264px minmax(0, 1fr)' : 'minmax(0, 1fr)'};
  height: calc(100vh - 48px);
  background: ${T.panel};
  color: ${T.text};
  -webkit-font-smoothing: antialiased;
  > aside {
    min-height: 0;
    border-right: 1px solid ${T.line};
  }
  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
    > aside {
      display: none;
    }
  }
`;

const Main = styled.main`
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-height: 0;
  min-width: 0;
  background: linear-gradient(${T.panel}, #fbfbfc);
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 0;
    padding: 8px 12px 0;
  }
  .bar:empty {
    padding: 0;
  }
  .bar button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: 13.5px;
    color: ${T.text2};
    cursor: pointer;
  }
  .bar button:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .bar button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .scroll {
    min-height: 0;
    overflow-y: auto;
    scroll-behavior: smooth;
  }
  .col {
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    padding: 8px 24px 32px;
  }
  .col.empty {
    min-height: 100%;
    display: grid;
  }
  .dock {
    padding: 0 24px 14px;
  }
  .dock > div {
    max-width: 760px;
    margin: 0 auto;
  }
  .bar .mob {
    display: none;
  }
  @media (max-width: 900px) {
    .mob {
      display: inline-flex !important;
    }
    .col,
    .dock {
      padding-left: 16px;
      padding-right: 16px;
    }
  }
`;

const Thread = styled.div`
  display: grid;
  gap: 28px;
  padding-top: 16px;
  .user {
    justify-self: end;
    max-width: min(85%, 560px);
    padding: 10px 16px;
    border-radius: 18px 18px 4px 18px;
    background: #f1f3f4;
    font-size: 15px;
    line-height: 1.55;
    color: ${T.text};
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .bot {
    display: grid;
    grid-template-columns: 30px minmax(0, 1fr);
    gap: 14px;
  }
  .avatar {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: ${T.panel};
    box-shadow: 0 0 0 1px ${T.line};
  }
  .thinking {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 30px;
    font-size: 14px;
    color: ${T.text2};
  }
  @media (max-width: 640px) {
    .bot {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }
  }
`;

const TableList = styled.div`
  max-height: 420px;
  overflow-y: auto;
  margin-top: 12px;
  label.ant-checkbox-wrapper {
    display: flex;
    align-items: flex-start;
    gap: 2px;
    margin: 0 !important;
    padding: 8px 10px;
    border-radius: 8px;
  }
  label.ant-checkbox-wrapper:hover {
    background: ${T.hover};
  }
  label.ant-checkbox-wrapper-checked {
    background: #f4f8fe;
  }
  .n {
    font-family: ${T.mono};
    font-size: 12.5px;
    font-weight: 600;
    color: ${T.text};
  }
  .d {
    display: block;
    font-size: 12.5px;
    color: ${T.text2};
  }
`;

export default function Home() {
  const [sessions, setSessions] = useState<Sessions>({});
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [draftMessages, setDraftMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [availableTables, setAvailableTables] = useState<
    Record<string, string>
  >({});
  const [selectedTables, setSelectedTables] = useState<string[]>([]);
  const [tableModalVisible, setTableModalVisible] = useState(false);
  const [tableQuery, setTableQuery] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingSTT, setIsProcessingSTT] = useState(false);
  const [paneHidden, setPaneHidden] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const settings = useModalAction();

  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    setSessions(loadSessions());
    try {
      setPaneHidden(localStorage.getItem(PANE_KEY) === '1');
    } catch {
      /* trình duyệt chặn localStorage — giữ mặc định */
    }
    fetch('/api/v1/tables')
      .then((res) => (res.ok ? res.json() : {}))
      .then(setAvailableTables)
      .catch(() => setAvailableTables({}));
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  const activeSession = activeSessionId ? sessions[activeSessionId] : null;
  const chatHistory: ChatMessage[] = activeSession?.messages || draftMessages;

  useEffect(() => {
    const box = scrollRef.current;
    if (box && chatHistory.length) box.scrollTop = box.scrollHeight;
  }, [chatHistory.length, loading, activeSessionId]);

  const sessionList: SessionItem[] = useMemo(
    () =>
      Object.values(sessions)
        .map((s) => ({
          id: s.id,
          title: s.title || 'Cuộc hỏi mới',
          updatedAt: s.updatedAt || 0,
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions],
  );

  const togglePane = (hidden: boolean) => {
    setPaneHidden(hidden);
    try {
      localStorage.setItem(PANE_KEY, hidden ? '1' : '0');
    } catch {
      /* bỏ qua */
    }
  };

  const createNewChat = () => {
    setActiveSessionId(null);
    setDraftMessages([]);
    setInput('');
    setDrawer(false);
  };

  const selectSession = (id: string) => {
    setActiveSessionId(id);
    setDraftMessages([]);
    setSessions(loadSessions());
    setDrawer(false);
  };

  const deleteSession = (id: string) => {
    const updated = { ...sessions };
    delete updated[id];
    setSessions(updated);
    saveSessions(updated);
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setDraftMessages([]);
    }
  };

  const updateSessionMessages = (
    id: string,
    messages: ChatMessage[],
    title?: string,
  ) => {
    const current = loadSessions();
    if (!current[id]) return;
    current[id].messages = messages;
    current[id].updatedAt = Date.now();
    if (title) current[id].title = title;
    setSessions({ ...current });
    saveSessions(current);
  };

  // --- Giọng nói (STT) ---
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        await uploadAudio();
      };
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      console.error('Microphone error:', err);
      message.error(
        'Không mở được micro — kiểm tra quyền micro của trình duyệt.',
      );
    }
  };

  const stopRecording = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    setIsProcessingSTT(true);
  };

  const uploadAudio = async () => {
    const mimeType = mediaRecorderRef.current?.mimeType || 'audio/webm';
    const ext = mimeType.includes('ogg')
      ? 'ogg'
      : mimeType.includes('mp4')
        ? 'mp4'
        : 'webm';
    const blob = new Blob(audioChunksRef.current, { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, `recording.${ext}`);
    formData.append('webhook_url', 'http://localhost/noop');
    try {
      const res = await fetch(STT_ENDPOINT, { method: 'POST', body: formData });
      if (!res.ok) throw new Error(`STT upload failed: ${res.status}`);
      const data = await res.json();
      if (!data.job_id) throw new Error('No job_id in response');
      await pollSttStatus(data.job_id);
    } catch (err) {
      console.error('STT error:', err);
      message.error('Không nhận dạng được giọng nói. Thử lại nhé.');
      setIsProcessingSTT(false);
    }
  };

  const pollSttStatus = async (jobId: string) => {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const res = await fetch(`${STT_ENDPOINT}/status/${jobId}`);
        if (!res.ok) throw new Error(`Status check failed: ${res.status}`);
        const data = await res.json();
        const status = (data.status || '').toLowerCase();
        if (status === 'success') {
          const transcript = data.transcription?.toLowerCase() || '';
          if (transcript)
            setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
          else message.warning('Không nghe rõ nội dung. Thử lại nhé.');
          setIsProcessingSTT(false);
          return;
        }
        if (['failed', 'error', 'cancelled'].includes(status))
          throw new Error(`STT job ${status}`);
      } catch (pollErr) {
        console.error('Poll error:', pollErr);
        message.error('Lỗi khi lấy kết quả nhận dạng giọng nói.');
        setIsProcessingSTT(false);
        return;
      }
    }
    message.error('Nhận dạng giọng nói quá lâu. Thử lại nhé.');
    setIsProcessingSTT(false);
  };

  // --- Gửi câu hỏi ---
  const sendMessage = async (text?: string) => {
    const query = (text || input).trim();
    if (!query || loading) return;
    setInput('');

    const isDraftMode = !activeSessionId;
    const newMessages: ChatMessage[] = [
      ...chatHistory,
      { role: 'user', content: query },
    ];
    let title = activeSession?.title || 'Cuộc hỏi mới';
    if (chatHistory.length === 0)
      title = query.length > 48 ? `${query.slice(0, 48)}…` : query;

    if (isDraftMode) setDraftMessages(newMessages);
    else updateSessionMessages(activeSessionId, newMessages, title);
    setLoading(true);

    const defaultEndpoint =
      (typeof window !== 'undefined' &&
        localStorage.getItem('chat_api_endpoint')) ||
      '/api/v1/chat';
    const endpoint = selectedTables.length
      ? defaultEndpoint.replace('/chat', '/chat_with_table')
      : defaultEndpoint;
    const body: Record<string, any> = {
      query,
      session_id: activeSessionId || `draft-${Date.now()}`,
      history: newMessages,
      num_recommend: 3,
    };
    if (selectedTables.length) body.selected_tables = selectedTables;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res
        .json()
        .catch(() => ({ error: `Lỗi ${res.status}` }));
      const failed = !res.ok || !!data.error;
      const aiMsg: ChatMessage = {
        role: 'assistant',
        content: failed
          ? String(data.error || data.detail || `Lỗi ${res.status}`)
          : data.answer,
        error: failed,
        sql: data.sql,
        data: data.data,
        chart_config: data.chart_config,
        recommend_questions: data.recommend_questions,
        execution_time_ms: data.execution_time_ms,
        slowest_node: data.slowest_node,
        // Popup "Vì sao ra kết quả này?" — lưu kèm tin nhắn để mở lại phiên cũ vẫn xem được.
        explanation: data.explanation,
        // Phiếu của câu trả lời — gửi lại trong lịch sử để câu nối tiếp ("còn khoá 2024?") sửa trên phiếu này.
        plan_ref: data.explanation?.plan_ref,
        // Mã câu trả lời — bấm 👍 / 👎 gửi kèm để quản trị viên xem đúng câu này (Câu hỏi cần xem).
        answer_id: data.answer_id,
        id: `ai-${Date.now()}`,
      };
      if (!failed && isDraftMode) {
        const id = `session-${Date.now()}`;
        const updated = {
          ...loadSessions(),
          [id]: {
            id,
            title,
            messages: [...newMessages, aiMsg],
            updatedAt: Date.now(),
          },
        };
        setSessions(updated);
        saveSessions(updated);
        setActiveSessionId(id);
        setDraftMessages([]);
      } else if (isDraftMode) {
        setDraftMessages([...newMessages, aiMsg]);
      } else {
        updateSessionMessages(activeSessionId, [...newMessages, aiMsg]);
      }
    } catch (e) {
      const errorMessage: ChatMessage = {
        role: 'assistant',
        content:
          'Không kết nối được máy chủ chatbot. Kiểm tra mạng rồi gửi lại.',
        error: true,
      };
      if (isDraftMode) setDraftMessages([...newMessages, errorMessage]);
      else
        updateSessionMessages(activeSessionId, [...newMessages, errorMessage]);
    } finally {
      setLoading(false);
    }
  };

  const tableRows = useMemo(() => {
    const needle = tableQuery.trim().toLowerCase();
    return Object.entries(availableTables).filter(
      ([name, desc]) =>
        !needle || `${name} ${desc || ''}`.toLowerCase().includes(needle),
    );
  }, [availableTables, tableQuery]);

  const composer = (
    <Composer
      value={input}
      onChange={setInput}
      onSend={() => sendMessage()}
      busy={loading}
      recording={isRecording}
      transcribing={isProcessingSTT}
      onMic={isRecording ? stopRecording : startRecording}
      tables={selectedTables.length}
      onTables={() => setTableModalVisible(true)}
    />
  );

  const pane = (
    <HistoryPane
      sessions={sessionList}
      activeId={activeSessionId}
      onSelect={selectSession}
      onNew={createNewChat}
      onDelete={deleteSession}
      onSettings={() => {
        setDrawer(false);
        settings.openModal();
      }}
      onCollapse={drawer ? undefined : () => togglePane(true)}
    />
  );

  return (
    <SimpleLayout loading={false}>
      <App $pane={!paneHidden} className="kb-admin">
        {!paneHidden && <aside>{pane}</aside>}
        <Main>
          <div className="bar">
            {paneHidden && (
              <>
                <button
                  type="button"
                  onClick={() => togglePane(false)}
                  aria-label="Hiện lịch sử"
                >
                  <MenuUnfoldOutlined /> Lịch sử
                </button>
                <button type="button" onClick={createNewChat}>
                  <PlusOutlined /> Cuộc hỏi mới
                </button>
              </>
            )}
            {!paneHidden && (
              <button
                type="button"
                className="mob"
                onClick={() => setDrawer(true)}
                aria-label="Mở lịch sử"
              >
                <MenuUnfoldOutlined /> Lịch sử
              </button>
            )}
          </div>
          <div className="scroll" ref={scrollRef}>
            <div className={`col${chatHistory.length ? '' : ' empty'}`}>
              {chatHistory.length === 0 ? (
                <Welcome
                  busy={loading}
                  onAsk={sendMessage}
                  composer={composer}
                />
              ) : (
                <Thread aria-live="polite">
                  {chatHistory.map((msg, idx) =>
                    msg.role === 'user' ? (
                      <div key={idx} className="user">
                        {msg.content}
                      </div>
                    ) : (
                      <div key={msg.id || idx} className="bot">
                        <span className="avatar" aria-hidden>
                          <Logo size={18} />
                        </span>
                        <AnswerBlock
                          msg={msg}
                          busy={loading}
                          onAsk={sendMessage}
                          question={
                            chatHistory
                              .slice(0, idx)
                              .reverse()
                              .find((m) => m.role === 'user')?.content
                          }
                        />
                      </div>
                    ),
                  )}
                  {loading && (
                    <div className="bot">
                      <span className="avatar" aria-hidden>
                        <Logo size={18} />
                      </span>
                      <div className="thinking" role="status">
                        <span className="chatbot-typing-dots" aria-hidden>
                          <span />
                          <span />
                          <span />
                        </span>
                        Đang tra dữ liệu…
                      </div>
                    </div>
                  )}
                </Thread>
              )}
            </div>
          </div>
          {chatHistory.length > 0 && (
            <div className="dock">
              <div>{composer}</div>
            </div>
          )}
        </Main>
      </App>

      <Drawer
        placement="left"
        visible={drawer}
        onClose={() => setDrawer(false)}
        width={300}
        closable={false}
        bodyStyle={{ padding: 0 }}
      >
        {pane}
      </Drawer>

      <Modal
        title="Giới hạn bảng cho câu hỏi"
        visible={tableModalVisible}
        onOk={() => setTableModalVisible(false)}
        onCancel={() => setTableModalVisible(false)}
        okText="Xong"
        cancelButtonProps={{ style: { display: 'none' } }}
        width={600}
      >
        <div style={{ fontSize: 13.5, color: T.text2 }}>
          Chọn bảng để chatbot chỉ tìm câu trả lời trong các bảng đó. Không chọn
          gì = dùng mọi bảng.
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: T.text3 }} />}
            placeholder="Tìm bảng"
            value={tableQuery}
            onChange={(e) => setTableQuery(e.target.value)}
          />
          {selectedTables.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedTables([])}
              style={{
                appearance: 'none',
                border: 0,
                background: 'none',
                font: 'inherit',
                fontSize: 13,
                color: T.brand,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              Bỏ chọn {selectedTables.length}
            </button>
          )}
        </div>
        <TableList>
          {!tableRows.length && (
            <div style={{ padding: 16, color: T.text3, fontSize: 13 }}>
              Không có bảng nào.
            </div>
          )}
          {tableRows.map(([name, desc]) => (
            <Checkbox
              key={name}
              checked={selectedTables.includes(name)}
              onChange={(e) =>
                setSelectedTables((prev) =>
                  e.target.checked
                    ? [...prev, name]
                    : prev.filter((t) => t !== name),
                )
              }
            >
              <span className="n">{name}</span>
              <span className="d">{desc || 'Chưa có mô tả'}</span>
            </Checkbox>
          ))}
        </TableList>
      </Modal>
      <Settings {...settings.state} onClose={settings.closeModal} />
    </SimpleLayout>
  );
}
