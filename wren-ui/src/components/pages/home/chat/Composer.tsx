import { useEffect, useState } from 'react';
import styled from 'styled-components';
import { getViewAs } from '@/utils/viewAs';
import { getAuth, isViewer } from '@/utils/auth';
import { Input, Tooltip } from 'antd';
import ArrowUpOutlined from '@ant-design/icons/ArrowUpOutlined';
import AudioOutlined from '@ant-design/icons/AudioOutlined';
import LoadingOutlined from '@ant-design/icons/LoadingOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import { T } from '@/components/pages/explore/theme';

// Ô hỏi: gõ / nói, Enter gửi. Nút "bảng" giới hạn chatbot chỉ dùng vài bảng (đổi sang API chat_with_table).
const Box = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  border-radius: 18px;
  background: ${T.panel};
  box-shadow:
    0 0 0 1px ${T.line},
    0 2px 6px rgba(32, 33, 36, 0.06),
    0 8px 24px rgba(32, 33, 36, 0.06);
  transition: box-shadow 0.15s ${T.ease};
  &:focus-within {
    box-shadow:
      0 0 0 1px #c4c7c5,
      0 0 0 4px rgba(188, 38, 38, 0.08),
      0 8px 24px rgba(32, 33, 36, 0.08);
  }
  textarea.ant-input {
    border: 0 !important;
    box-shadow: none !important;
    background: none;
    resize: none;
    padding: 14px 16px 4px !important;
    font-size: 15px;
    line-height: 1.55;
    color: ${T.text};
  }
  textarea.ant-input::placeholder {
    color: ${T.text3};
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px 8px 10px;
  }
  .chip {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .chip:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .chip.on {
    color: #174ea6;
    background: #e8f0fe;
  }
  .sp {
    flex: 1;
  }
  .ic {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 50%;
    background: none;
    font-size: 17px;
    color: ${T.text2};
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      transform 0.1s ${T.ease};
  }
  .ic:hover:not(:disabled) {
    background: ${T.hover};
    color: ${T.text};
  }
  .ic:active:not(:disabled) {
    transform: scale(0.95);
  }
  .ic:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ic.rec {
    color: ${T.brand};
    background: rgba(188, 38, 38, 0.1);
    animation: rec 1.4s ease-in-out infinite;
  }
  .send {
    background: ${T.brand};
    color: #fff;
  }
  .send:hover:not(:disabled) {
    background: ${T.brandHover};
    color: #fff;
  }
  .send:disabled {
    background: #e8eaed;
    color: ${T.text3};
    opacity: 1;
  }
  .chip:focus-visible,
  .ic:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  @keyframes rec {
    50% {
      box-shadow: 0 0 0 6px rgba(188, 38, 38, 0.08);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ic.rec {
      animation: none;
    }
  }
`;

const Foot = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 6px 0;
  font-size: 12px;
  color: ${T.text3};
  kbd {
    padding: 0 5px;
    border-radius: 4px;
    background: ${T.hover};
    font-family: inherit;
    font-size: 11.5px;
    color: ${T.text2};
  }
  .by {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .by img {
    height: 16px;
    width: auto;
  }
  @media (max-width: 640px) {
    .keys {
      display: none;
    }
  }
`;

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  recording: boolean;
  transcribing: boolean;
  onMic: () => void;
  tables: number;
  onTables: () => void;
}

export default function Composer({
  value,
  onChange,
  onSend,
  busy,
  recording,
  transcribing,
  onMic,
  tables,
  onTables,
}: Props) {
  // Đang "xem với quyền của" người bị giới hạn: không có đường chọn bảng thô (máy chủ chỉ trả lời qua chủ đề)
  const [sudo, setSudo] = useState(false);
  useEffect(() => setSudo(!!getViewAs() || isViewer(getAuth()?.user)), []);
  return (
    <div>
      <Box>
        <Input.TextArea
          aria-label="Câu hỏi"
          placeholder="Hỏi về sinh viên, điểm, lớp, tuyển sinh…"
          autoSize={{ minRows: 1, maxRows: 7 }}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPressEnter={(e) => {
            if (!e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy) onSend();
            }
          }}
        />
        <div className="row">
          {!sudo && (
            <Tooltip title="Chỉ cho chatbot dùng các bảng bạn chọn">
              <button
                type="button"
                className={`chip${tables ? ' on' : ''}`}
                onClick={onTables}
              >
                <TableOutlined />
                {tables ? `Giới hạn ${tables} bảng` : 'Chọn bảng'}
              </button>
            </Tooltip>
          )}
          <span className="sp" />
          <Tooltip
            title={
              recording
                ? 'Dừng ghi âm'
                : transcribing
                  ? 'Đang nhận dạng…'
                  : 'Hỏi bằng giọng nói'
            }
          >
            <button
              type="button"
              className={`ic${recording ? ' rec' : ''}`}
              aria-label={recording ? 'Dừng ghi âm' : 'Hỏi bằng giọng nói'}
              aria-pressed={recording}
              disabled={transcribing || busy}
              onClick={onMic}
            >
              {transcribing ? <LoadingOutlined /> : <AudioOutlined />}
            </button>
          </Tooltip>
          <button
            type="button"
            className="ic send"
            aria-label="Gửi câu hỏi"
            disabled={!value.trim() || busy}
            onClick={onSend}
          >
            {busy ? <LoadingOutlined /> : <ArrowUpOutlined />}
          </button>
        </div>
      </Box>
      <Foot>
        <span className="keys">
          <kbd>Enter</kbd> gửi · <kbd>Shift</kbd> + <kbd>Enter</kbd> xuống dòng
        </span>
        <span className="by">
          <img src="/images/ript-logo.png" alt="" />
          Powered by RIPT
        </span>
      </Foot>
    </div>
  );
}
