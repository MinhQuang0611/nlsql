import { ReactNode, useEffect, useState } from 'react';
import styled from 'styled-components';
import TeamOutlined from '@ant-design/icons/TeamOutlined';
import TrophyOutlined from '@ant-design/icons/TrophyOutlined';
import FileDoneOutlined from '@ant-design/icons/FileDoneOutlined';
import RiseOutlined from '@ant-design/icons/RiseOutlined';
import ArrowRightOutlined from '@ant-design/icons/ArrowRightOutlined';
import ApartmentOutlined from '@ant-design/icons/ApartmentOutlined';
import ReadOutlined from '@ant-design/icons/ReadOutlined';
import LineChartOutlined from '@ant-design/icons/LineChartOutlined';
import AppstoreOutlined from '@ant-design/icons/AppstoreOutlined';
import EyeOutlined from '@ant-design/icons/EyeOutlined';
import { Logo } from '@/components/Logo';
import { T } from '@/components/pages/explore/theme';
import { scopeText } from '@/utils/viewAs';

// Màn hình chào: một điểm nhấn duy nhất là ô hỏi ở giữa màn hình. Bên dưới là các chủ đề dạng nút nhỏ — bấm một chủ
// đề mới hiện câu gợi ý (không bày hết cùng lúc). Chủ đề + câu gợi ý lấy từ máy chủ (GET /api/v1/chat/suggestions):
// câu mẫu đã duyệt của các chủ đề NGƯỜI HỎI được vào, chạy ra số liệu trong phạm vi của họ — như verified queries làm
// câu gợi ý của Cortex Analyst. Máy chủ lỗi thì dùng bộ câu cố định dưới (đã trả lời đúng trong bộ đánh giá).
const ICON: Record<string, ReactNode> = {
  ho_so_sinh_vien: <TeamOutlined />,
  ket_qua_hoc_tap: <TrophyOutlined />,
  diem_hoc_phan: <FileDoneOutlined />,
  lop_hanh_chinh: <ApartmentOutlined />,
  danh_muc_dao_tao: <ReadOutlined />,
  ket_qua_hoc_ky: <LineChartOutlined />,
};

interface Scope {
  username: string;
  label: string;
  groups: string[];
  attributes: Record<string, unknown>;
  sudo: boolean;
}

const FALLBACK: {
  key: string;
  title: string;
  icon: ReactNode;
  questions: string[];
}[] = [
  {
    key: 'sv',
    title: 'Hồ sơ sinh viên',
    icon: <TeamOutlined />,
    questions: [
      'Trường hiện có bao nhiêu sinh viên đang theo học?',
      'Số sinh viên đang học theo từng trình độ đào tạo',
      'Tỉ lệ nữ của từng cơ sở đào tạo',
    ],
  },
  {
    key: 'kq',
    title: 'Kết quả học tập',
    icon: <TrophyOutlined />,
    questions: [
      'Điểm trung bình tích luỹ hệ 4 của toàn trường là bao nhiêu?',
      'Tỉ lệ sinh viên giỏi trở lên là bao nhiêu?',
      'Có bao nhiêu sinh viên đang nợ tín chỉ?',
    ],
  },
  {
    key: 'hp',
    title: 'Điểm học phần',
    icon: <FileDoneOutlined />,
    questions: [
      'Môn nào có nhiều lượt trượt nhất?',
      'Số lượt trượt theo từng học kỳ trong năm học này',
      'Tỉ lệ lượt học lại trong năm học trước là bao nhiêu?',
    ],
  },
  {
    key: 'ts',
    title: 'Tuyển sinh',
    icon: <RiseOutlined />,
    questions: [
      'Số sinh viên nhập học mỗi năm trong 3 năm gần đây',
      'So với năm trước, số sinh viên nhập học năm nay tăng bao nhiêu?',
      'Năm ngoái trường tuyển được bao nhiêu sinh viên?',
    ],
  },
];

type Topic = {
  key: string;
  title: string;
  icon: ReactNode;
  questions: string[];
};
const TOPICS: Topic[] = FALLBACK;

const Wrap = styled.section`
  display: grid;
  justify-items: center;
  align-content: center;
  min-height: 100%;
  padding: 24px 0 8vh;
  text-align: center;
  .mark {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    border-radius: 18px;
    background: ${T.panel};
    box-shadow:
      0 0 0 1px ${T.line},
      0 2px 8px rgba(32, 33, 36, 0.06);
  }
  h1 {
    margin: 20px 0 0;
    font-size: 30px;
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.025em;
    color: ${T.text};
    text-wrap: balance;
  }
  .sub {
    margin: 8px 0 0;
    font-size: 15px;
    color: ${T.text2};
  }
  .scope {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
    padding: 4px 12px;
    border-radius: 999px;
    background: #fffaeb;
    box-shadow: 0 0 0 1px #fedf89;
    color: #7a2e0e;
    font-size: 13px;
    max-width: 100%;
  }
  .scope b {
    font-weight: 600;
  }
  .scope .sc {
    color: #93370d;
    opacity: 0.8;
    font-size: 12.5px;
  }
  .ask {
    width: 100%;
    max-width: 680px;
    margin-top: 28px;
    text-align: left;
  }
  .topics {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 20px;
  }
  .topic {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 34px;
    padding: 0 14px;
    border: 0;
    border-radius: 999px;
    background: ${T.panel};
    box-shadow: 0 0 0 1px ${T.line};
    font: inherit;
    font-size: 13.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
    transition:
      box-shadow 0.12s ${T.ease},
      color 0.12s ${T.ease},
      background 0.12s ${T.ease};
  }
  .topic .anticon {
    color: ${T.text3};
    transition: color 0.12s ${T.ease};
  }
  .topic:hover {
    color: ${T.text};
    box-shadow: 0 0 0 1px #c4c7c5;
  }
  .topic[aria-pressed='true'] {
    color: ${T.text};
    background: #fdf0ef;
    box-shadow: 0 0 0 1px #f4c7c3;
  }
  .topic[aria-pressed='true'] .anticon {
    color: ${T.brand};
  }
  .topic:focus-visible,
  .q:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .qs {
    width: 100%;
    max-width: 680px;
    margin-top: 12px;
    display: grid;
    text-align: left;
    animation: qsIn 0.18s cubic-bezier(0.23, 1, 0.32, 1);
  }
  .q {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 11px 14px;
    border: 0;
    border-radius: 10px;
    background: none;
    font: inherit;
    font-size: 14.5px;
    text-align: left;
    color: ${T.text};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .q + .q {
    box-shadow: 0 -1px 0 ${T.lineSoft};
  }
  .q > span:first-child {
    flex: 1;
    min-width: 0;
  }
  .q .anticon {
    flex: none;
    font-size: 12px;
    color: ${T.text3};
    transition:
      transform 0.15s ${T.ease},
      color 0.15s ${T.ease};
  }
  .q:hover:not(:disabled) {
    background: ${T.hover};
  }
  .q:hover:not(:disabled) .anticon {
    color: ${T.brand};
    transform: translateX(2px);
  }
  .q:disabled {
    color: ${T.text3};
    cursor: default;
  }
  @keyframes qsIn {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .qs {
      animation: none;
    }
  }
  @media (max-width: 640px) {
    padding-bottom: 24px;
    .topics {
      flex-wrap: nowrap;
      justify-content: flex-start;
      width: calc(100% + 32px);
      margin-left: -16px;
      margin-right: -16px;
      padding: 2px 16px;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .topics::-webkit-scrollbar {
      display: none;
    }
    .topic {
      flex: none;
    }
    h1 {
      font-size: 23px;
    }
    .sub {
      font-size: 14px;
    }
  }
`;

export default function Welcome({
  busy,
  onAsk,
  composer,
}: {
  busy: boolean;
  onAsk: (q: string) => void;
  composer: ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [scope, setScope] = useState<Scope | null>(null);
  useEffect(() => {
    fetch('/api/v1/chat/suggestions?domain=qldt&per_topic=3')
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(
        (d: {
          topics: { view: string; label: string; questions: string[] }[];
          scope: Scope | null;
        }) => {
          setScope(d.scope);
          setTopics(
            d.topics.map((t) => ({
              key: t.view,
              title: t.label,
              icon: ICON[t.view] || <AppstoreOutlined />,
              questions: t.questions,
            })),
          );
        },
      )
      .catch(() => setTopics(TOPICS));
  }, []);
  const list = topics || [];
  const topic = list.find((t) => t.key === open);
  return (
    <Wrap aria-labelledby="chat-hello">
      <span className="mark" aria-hidden>
        <Logo size={40} />
      </span>
      <h1 id="chat-hello">Xin chào! Bạn muốn hỏi gì về dữ liệu?</h1>
      <p className="sub">
        Sinh viên, kết quả học tập, điểm học phần, tuyển sinh của PTIT
      </p>
      {scope && (
        <span className="scope" role="note">
          <EyeOutlined />
          <span>
            {scope.sudo ? 'Đang xem với quyền của' : 'Theo quyền của'}{' '}
            <b>{scope.label}</b>
          </span>
          {scopeText(scope) && <span className="sc">· {scopeText(scope)}</span>}
        </span>
      )}
      <div className="ask">{composer}</div>
      <div className="topics" role="group" aria-label="Gợi ý theo chủ đề">
        {list.map((t) => (
          <button
            key={t.key}
            type="button"
            className="topic"
            aria-pressed={open === t.key}
            aria-controls="chat-suggest"
            onClick={() => setOpen(open === t.key ? null : t.key)}
          >
            {t.icon}
            {t.title}
          </button>
        ))}
      </div>
      {topic && (
        <div className="qs" id="chat-suggest" key={topic.key}>
          {topic.questions.map((q) => (
            <button
              key={q}
              type="button"
              className="q"
              disabled={busy}
              onClick={() => onAsk(q)}
            >
              <span>{q}</span>
              <ArrowRightOutlined />
            </button>
          ))}
        </div>
      )}
    </Wrap>
  );
}
