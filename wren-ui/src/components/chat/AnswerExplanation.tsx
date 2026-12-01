import { ReactNode, useState } from 'react';
import { Button, Drawer, message } from 'antd';
import styled from 'styled-components';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import EyeOutlined from '@ant-design/icons/EyeOutlined';
import SafetyCertificateOutlined from '@ant-design/icons/SafetyCertificateOutlined';
import RobotOutlined from '@ant-design/icons/RobotOutlined';
import MessageOutlined from '@ant-design/icons/MessageOutlined';
import ReadOutlined from '@ant-design/icons/ReadOutlined';
import QuestionCircleOutlined from '@ant-design/icons/QuestionCircleOutlined';
import StopOutlined from '@ant-design/icons/StopOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import CopyOutlined from '@ant-design/icons/CopyOutlined';
import RightOutlined from '@ant-design/icons/RightOutlined';
import { T } from '@/components/pages/explore/theme';
import SlipLog, { Pill, SlipTrace, slipVerdict } from './SlipLog';

// "Vì sao ra kết quả này?" — ngăn bên phải cạnh câu trả lời. Dữ liệu do backend dựng sẵn (utils/explain.py), ở đây chỉ
// trình bày, không suy luận thêm. Thứ tự đọc theo câu hỏi của người xem số:
//   1. tin được tới đâu (đường đi: hệ thống ghép SQL từ định nghĩa đã duyệt / AI viết SQL / FAQ / tài liệu…)
//   2. có gì cần lưu ý (giá trị không có trong dữ liệu, cảnh báo, lỗi)
//   3. con số được tính thế nào ("Cách tính": chỉ tiêu, lọc, chia nhóm — cùng màu loại trường với Khám phá)
//   4. các bước hệ thống đã đi qua
//   5. chi tiết kỹ thuật (SQL, bảng, tài liệu đã đọc, lượt gọi AI, thời gian) — gập sẵn, cho người quản trị.
export interface Explanation {
  intent: string;
  intent_label: string;
  domain: string;
  domain_label: string;
  faq: { question: string; score: number } | null;
  standalone_query?: string | null;
  dictionary_used: boolean;
  plan: {
    values: {
      phrase: string;
      column: string;
      op?: string;
      value: string;
      source?: 'question' | 'default' | 'time';
      note?: string | null;
    }[];
    invalid_values: {
      phrase: string;
      column: string;
      value: string;
      problem: string;
    }[];
    warnings: string[];
    reason: string;
    metric: {
      name: string;
      label: string;
      expr: string;
      defaults: { label: string; expr: string }[];
      note: string;
    } | null;
    extra_metrics?: {
      name: string;
      label: string;
      expr: string;
      defaults: { label: string; expr: string }[];
      note: string;
    }[];
    group_by?: string[];
    order?: 'desc' | 'asc' | null;
    top_n?: number | null;
    rule: {
      label: string;
      condition: string;
      mode: 'count' | 'entity';
      outcome_true: string;
      verdict: string | null;
      verdict_detail: string;
    } | null;
  } | null;
  tables: { name: string; label: string; declared: boolean; bridge: boolean }[];
  joins: string[];
  documents: {
    id: string;
    title: string;
    score: number | null;
    excerpt: string;
  }[];
  examples: string[];
  checks: {
    step: 'sql_check' | 'data_check';
    attempt: number;
    accepted: boolean;
    reasons: string[];
  }[];
  row_count: number;
  reasoning: string;
  error: string | null;
  node_times: Record<string, number>;
  sql_source?: 'compiled' | 'generated';
  explore_link?: string | null; // trang Khám phá mở sẵn đúng chủ đề / chỉ tiêu / bộ lọc của câu trả lời
  slip?: SlipTrace | null; // phiếu AI điền, từng lượt + lỗi bị trả lại (agents/view_planner.py)
  // "Xem với quyền của": giới hạn hệ thống tự thêm vào SQL theo người hỏi (semantic/access.py)
  access?: {
    user: { username: string; label: string; groups: string[]; sudo?: boolean };
    scope: string[];
    denied?: string | null;
  } | null;
  summary?: {
    standalone_query?: string | null;
    tables: string[];
    metric: {
      label: string;
      expr: string;
      defaults: { label: string; expr: string }[];
    } | null;
    extra_metrics?: {
      label: string;
      expr: string;
      defaults: { label: string; expr: string }[];
    }[];
    metric_candidates: string[];
    subject?: string | null;
    subject_released?: string[];
    view?: string[];
    view_pick?: 'code' | 'llm' | 'follow' | 'admin' | 'example' | null;
    planner?: 'view' | null;
    view_label?: string | null;
    planner_fallback?: boolean;
    follow_up?: boolean;
    values: {
      phrase: string;
      column: string;
      op?: string;
      value: string;
      source?: 'question' | 'default' | 'time';
      note?: string | null;
    }[];
    invalid_values: { phrase: string; column: string; value: string }[];
    rule: { label: string; condition: string } | null;
    group_by: string[];
    order?: 'desc' | 'asc' | null;
    top_n?: number | null;
    path:
      | 'compiled'
      | 'generated'
      | 'faq'
      | 'knowledge'
      | 'clarify'
      | 'unanswerable'
      | 'none';
    fixes: string[];
    blocked: number;
    llm_calls: string[];
    total_ms: number;
  };
}

const NODE_LABELS: Record<string, string> = {
  faq: 'Tìm trong FAQ',
  router: 'Phân loại câu hỏi',
  schema: 'Chọn chủ đề, lập phiếu',
  knowledge: 'Tìm quy định nghiệp vụ',
  compile: 'Ghép SQL từ phiếu',
  sql_gen: 'AI viết SQL',
  sql_check: 'Kiểm tra SQL',
  execute: 'Chạy truy vấn',
  data_check: 'Kiểm tra kết quả',
  chart: 'Dựng biểu đồ',
  answer: 'Soạn câu trả lời',
};

type Tone = 'ok' | 'info' | 'neutral' | 'warn' | 'bad';

const TONES: Record<Tone, { fg: string; bg: string; line: string }> = {
  ok: { fg: '#0d652d', bg: '#e6f4ea', line: '#b7e1c3' },
  info: { fg: '#174ea6', bg: '#e8f0fe', line: '#c6dafc' },
  neutral: { fg: T.text2, bg: '#f1f3f4', line: T.line },
  warn: { fg: '#8a4b00', bg: '#fef7e0', line: '#fbe2a1' },
  bad: { fg: '#a50e0e', bg: '#fce8e6', line: '#f6c6c1' },
};

const PATHS: Record<
  string,
  { tone: Tone; icon: ReactNode; title: string; text: string }
> = {
  compiled: {
    tone: 'ok',
    icon: <SafetyCertificateOutlined />,
    title: 'Tính từ định nghĩa đã duyệt',
    text: 'AI chỉ chọn chỉ tiêu và điều kiện có sẵn; câu SQL do hệ thống ghép, AI không tự viết.',
  },
  generated: {
    tone: 'info',
    icon: <RobotOutlined />,
    title: 'AI viết SQL, hệ thống kiểm tra',
    text: 'Câu hỏi chưa diễn tả được bằng chỉ tiêu có sẵn nên AI viết SQL theo kế hoạch; hệ thống kiểm tra trước khi chạy.',
  },
  faq: {
    tone: 'neutral',
    icon: <MessageOutlined />,
    title: 'Trả lời từ câu hỏi thường gặp',
    text: 'Câu hỏi đủ giống một câu soạn sẵn nên trả lời luôn, không truy vấn dữ liệu.',
  },
  knowledge: {
    tone: 'neutral',
    icon: <ReadOutlined />,
    title: 'Trả lời từ quy định / tài liệu',
    text: 'Câu trả lời dựa trên quy định nghiệp vụ, không truy vấn dữ liệu.',
  },
  clarify: {
    tone: 'neutral',
    icon: <QuestionCircleOutlined />,
    title: 'Hỏi lại cho rõ',
    text: 'Câu hỏi có nhiều cách hiểu nên hệ thống hỏi lại trước khi truy vấn.',
  },
  unanswerable: {
    tone: 'neutral',
    icon: <StopOutlined />,
    title: 'Ngoài dữ liệu hiện có',
    text: 'Không chủ đề nào có thông tin câu hỏi cần — hệ thống báo không trả lời được thay vì đoán.',
  },
  none: {
    tone: 'bad',
    icon: <WarningOutlined />,
    title: 'Không tạo được truy vấn',
    text: 'Hệ thống không dựng được câu truy vấn hợp lệ cho câu hỏi này.',
  },
};

const OPS: Record<string, string> = {
  '=': '=',
  '!=': '≠',
  '>': '>',
  '>=': '≥',
  '<': '<',
  '<=': '≤',
  IN: 'là',
  'NOT IN': 'không phải',
  LIKE: 'chứa',
};

const percent = (score: number | null | undefined) =>
  typeof score === 'number' ? `${Math.round(score * 100)}%` : '';

const seconds = (ms: number) =>
  ms < 1000
    ? `${Math.round(ms)} ms`
    : `${(ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây`;

const lastPart = (g: string) => g.split('›').pop()?.trim() || g;

// ── Giao diện ─────────────────────────────────────────────────────────────────────────────────────────────────────

const Panel = styled.div`
  display: grid;
  gap: 20px;
  color: ${T.text};
  font-size: 14px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  h3 {
    margin: 0 0 8px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: ${T.text3};
  }
  code,
  .mono {
    font-family: ${T.mono};
    font-size: 12px;
  }
`;

const Head = styled.header`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  .t {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: ${T.text};
  }
  .q {
    margin-top: 4px;
    font-size: 13.5px;
    color: ${T.text2};
    overflow-wrap: anywhere;
  }
  .x {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin: -4px -6px 0 0;
    border: 0;
    border-radius: 8px;
    background: none;
    color: ${T.text2};
    cursor: pointer;
  }
  .x:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .x:focus-visible {
    outline: 2px solid ${T.brand};
  }
`;

const Verdict = styled.div<{ $tone: Tone }>`
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  background: ${(p) => TONES[p.$tone].bg};
  box-shadow: inset 0 0 0 1px ${(p) => TONES[p.$tone].line};
  .ic {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.7);
    color: ${(p) => TONES[p.$tone].fg};
    font-size: 15px;
  }
  b {
    display: block;
    font-weight: 600;
    color: ${(p) => TONES[p.$tone].fg};
  }
  span {
    font-size: 13px;
    color: ${T.text2};
  }
  a {
    color: #174ea6;
    font-weight: 500;
  }
`;

// Giới hạn theo quyền — hổ phách như viên "Đang xem với quyền của" trên thanh đầu trang (components/ViewAsMenu.tsx)
const AccessNote = styled.div`
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  gap: 10px;
  margin: 0 0 16px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #fedf89;
  background: #fffaeb;
  color: #7a2e0e;
  font-size: 13.5px;
  line-height: 1.55;
  .anticon {
    margin-top: 4px;
  }
  b {
    font-weight: 600;
  }
  .cond {
    display: inline-block;
    font-weight: 600;
    color: #93370d;
  }
  small {
    display: block;
    margin-top: 2px;
    font-size: 12.5px;
    color: #93370d;
    opacity: 0.85;
  }
`;

const Notes = styled.ul`
  list-style: none;
  margin: 0;
  padding: 10px 14px;
  display: grid;
  gap: 6px;
  border-radius: 12px;
  background: ${TONES.warn.bg};
  box-shadow: inset 0 0 0 1px ${TONES.warn.line};
  li {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr);
    gap: 8px;
    font-size: 13.5px;
    color: #5f3a00;
  }
  li .anticon {
    margin-top: 4px;
    color: ${TONES.warn.fg};
  }
  li.bad {
    color: ${TONES.bad.fg};
  }
  li.bad .anticon {
    color: ${TONES.bad.fg};
  }
  small {
    display: block;
    color: #8a6a3a;
  }
`;

// "Cách tính": thẻ phiếu — mỗi dòng một mảnh, nhãn trái, nội dung phải.
const Recipe = styled.section`
  border-radius: 12px;
  background: ${T.panel};
  box-shadow:
    0 0 0 1px ${T.line},
    0 1px 2px rgba(32, 33, 36, 0.04);
  overflow: hidden;
  > header {
    padding: 12px 16px 10px;
    border-bottom: 1px solid ${T.lineSoft};
  }
  > header h3 {
    margin: 0;
  }
  .sum {
    margin-top: 4px;
    font-size: 14.5px;
    line-height: 1.55;
    color: ${T.text};
  }
  .row {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    gap: 12px;
    padding: 10px 16px;
  }
  .row + .row {
    border-top: 1px dashed ${T.lineSoft};
  }
  .k {
    font-size: 12.5px;
    font-weight: 500;
    color: ${T.text3};
    padding-top: 2px;
  }
  .v {
    min-width: 0;
    display: grid;
    gap: 6px;
  }
  .sub {
    font-size: 12.5px;
    color: ${T.text3};
  }
  .from {
    font-size: 12.5px;
    color: ${T.text3};
  }
  @media (max-width: 480px) {
    .row {
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
  }
`;

// Các bước: dòng thời gian gọn, chấm màu theo kết quả từng bước.
const Steps = styled.ol`
  list-style: none;
  margin: 0;
  padding: 0;
  > li {
    position: relative;
    display: grid;
    grid-template-columns: 20px minmax(0, 1fr);
    gap: 12px;
    padding-bottom: 14px;
  }
  > li:last-child {
    padding-bottom: 0;
  }
  > li::before {
    content: '';
    position: absolute;
    left: 9px;
    top: 18px;
    bottom: -2px;
    width: 2px;
    border-radius: 1px;
    background: ${T.lineSoft};
  }
  > li:last-child::before {
    display: none;
  }
  .dot {
    position: relative;
    z-index: 1;
    width: 20px;
    height: 20px;
    margin-top: 1px;
    border-radius: 50%;
    display: grid;
    place-items: center;
  }
  .dot::after {
    content: '';
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
  }
  .dot.ok {
    color: #1e8e3e;
    background: #e6f4ea;
  }
  .dot.warn {
    color: #e37400;
    background: #fef7e0;
  }
  .dot.bad {
    color: #d93025;
    background: #fce8e6;
  }
  .dot.neutral {
    color: #9aa0a6;
    background: #f1f3f4;
  }
  .l {
    font-size: 13.5px;
    font-weight: 500;
    color: ${T.text};
  }
  .d {
    font-size: 13px;
    color: ${T.text2};
    overflow-wrap: anywhere;
  }
  .d ul {
    margin: 4px 0 0;
    padding-left: 18px;
    color: ${T.text3};
  }
  .d .lnk {
    appearance: none;
    display: inline-block;
    margin-top: 2px;
    padding: 0;
    border: 0;
    background: none;
    font-size: 12.5px;
    font-weight: 500;
    color: #174ea6;
    cursor: pointer;
  }
  .d .lnk:hover {
    text-decoration: underline;
  }
  .d .lnk:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
    border-radius: 2px;
  }
`;

// Chi tiết kỹ thuật: các khối gập (<details>), mặc định đóng.
const Tech = styled.section`
  display: grid;
  border-radius: 12px;
  box-shadow: 0 0 0 1px ${T.line};
  overflow: hidden;
  details + details {
    border-top: 1px solid ${T.lineSoft};
  }
  summary {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 11px 14px;
    list-style: none;
    font-size: 13.5px;
    font-weight: 500;
    color: ${T.text};
    cursor: pointer;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary .chev {
    font-size: 10px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  details[open] summary .chev {
    transform: rotate(90deg);
  }
  summary .meta {
    margin-left: auto;
    font-size: 12.5px;
    font-weight: 400;
    color: ${T.text3};
  }
  summary:hover {
    background: #fafbfc;
  }
  summary:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .in {
    padding: 2px 14px 14px 34px;
    display: grid;
    gap: 8px;
    font-size: 13px;
    color: ${T.text2};
  }
  pre {
    position: relative;
    margin: 0;
    padding: 10px 40px 10px 12px;
    border-radius: 8px;
    background: #f8f9fa;
    box-shadow: inset 0 0 0 1px ${T.lineSoft};
    font-family: ${T.mono};
    font-size: 12px;
    line-height: 1.6;
    color: ${T.text};
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 320px;
    overflow: auto;
  }
  .cp {
    position: absolute;
    top: 6px;
    right: 6px;
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 6px;
    background: ${T.panel};
    box-shadow: 0 0 0 1px ${T.line};
    color: ${T.text2};
    cursor: pointer;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    padding: 1px 8px;
    border-radius: 6px;
    background: #f1f3f4;
    font-size: 12.5px;
    color: ${T.text};
  }
  .doc {
    display: grid;
    gap: 2px;
  }
  .doc .top {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .doc a {
    color: ${T.text};
    font-weight: 500;
  }
  .doc a:hover {
    color: #174ea6;
    text-decoration: underline;
  }
  .doc .sc {
    margin-left: auto;
    font-size: 12px;
    color: ${T.text3};
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .doc p {
    margin: 0;
    font-size: 12.5px;
    color: ${T.text3};
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .time {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 90px 56px;
    align-items: center;
    gap: 10px;
    font-size: 12.5px;
  }
  .time i {
    height: 6px;
    border-radius: 3px;
    background: #f1f3f4;
    overflow: hidden;
  }
  .time i b {
    display: block;
    height: 100%;
    background: #9aa0a6;
    border-radius: 3px;
  }
  .time span:last-child {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: ${T.text3};
  }
`;

function Block({
  id,
  title,
  meta,
  children,
}: {
  id?: string;
  title: string;
  meta?: string;
  children: ReactNode;
}) {
  return (
    <details id={id}>
      <summary>
        <RightOutlined className="chev" />
        {title}
        {meta && <span className="meta">{meta}</span>}
      </summary>
      <div className="in">{children}</div>
    </details>
  );
}

function Content({
  e,
  sql,
  onClose,
}: {
  e: Explanation;
  sql?: string;
  onClose: () => void;
}) {
  const s = e.summary;
  const plan = e.plan;
  const pathKey =
    s?.path || (e.faq ? 'faq' : sql ? e.sql_source || 'generated' : 'none');
  const path = PATHS[pathKey] || PATHS.generated;
  const question = s?.standalone_query || e.standalone_query;

  // ── cần lưu ý
  const notes: { text: ReactNode; sub?: string; bad?: boolean }[] = [];
  if (e.error) notes.push({ text: e.error, bad: true });
  (plan?.invalid_values || []).forEach((v) =>
    notes.push({
      text: `“${v.phrase}” không có trong dữ liệu (${v.column} = ${v.value})`,
      sub: v.problem || undefined,
    }),
  );
  (plan?.warnings || []).forEach((w) => notes.push({ text: w }));

  // ── cách tính
  const metrics = [plan?.metric, ...(plan?.extra_metrics || [])].filter(
    Boolean,
  );
  const values = plan?.values || s?.values || [];
  const asked = values.filter((v) => v.source !== 'default');
  const defaults = [
    ...metrics.flatMap((m) =>
      m.defaults.map((d) => ({ label: d.label, expr: d.expr })),
    ),
    ...values
      .filter((v) => v.source === 'default')
      .map((v) => ({
        label: v.phrase || v.value,
        expr: `${v.column} = ${v.value}`,
      })),
  ];
  const groups = (plan?.group_by?.length ? plan.group_by : s?.group_by) || [];
  const order = plan?.order ?? s?.order;
  const topN = plan?.top_n ?? s?.top_n;
  const hasRecipe =
    metrics.length > 0 || asked.length > 0 || groups.length > 0 || !!plan?.rule;

  const summaryLine = (
    <>
      {metrics.length ? metrics.map((m) => m.label).join(', ') : 'Kết quả'}
      {groups.length > 0 && <> theo {groups.map(lastPart).join(', ')}</>}
      {asked.length > 0 && <>, lọc {asked.map((v) => v.value).join(', ')}</>}
      {order && (
        <>
          , {topN ? `lấy ${topN} nhóm ` : 'xếp '}
          {order === 'desc' ? 'cao nhất' : 'thấp nhất'}
        </>
      )}
      .
    </>
  );

  // ── các bước
  const sqlRejects = e.checks.filter((c) => !c.accepted).length;
  const keptOdd = e.checks.some((c) => c.step === 'data_check' && c.accepted);
  const steps: { tone: Tone; label: string; detail?: ReactNode }[] = [];
  steps.push({
    tone: 'ok',
    label: 'Hiểu câu hỏi',
    detail: (
      <>
        {e.intent_label}
        {!e.faq && e.domain_label ? ` · ${e.domain_label}` : ''}
        {s?.follow_up && ' · câu nối tiếp: sửa trên phiếu của câu trước'}
      </>
    ),
  });
  if (e.faq)
    steps.push({
      tone: 'ok',
      label: 'Khớp câu hỏi thường gặp',
      detail: (
        <>
          “{e.faq.question}” · giống {percent(e.faq.score)} ·{' '}
          <a href="/faq">mở FAQ</a>
        </>
      ),
    });
  if (s?.view_label)
    steps.push({
      tone: 'ok',
      label: `Chọn chủ đề “${s.view_label}”`,
      detail:
        s.view_pick === 'code'
          ? 'Câu hỏi nhắc đúng tên chỉ tiêu của chủ đề này'
          : s.view_pick === 'follow'
            ? 'Giữ chủ đề của câu trước'
            : s.view_pick === 'example'
              ? 'Giống một câu mẫu đã duyệt'
              : s.view_pick === 'admin'
                ? 'Chủ đề chọn sẵn'
                : 'AI chọn trong danh sách chủ đề',
    });
  // Lượt AI điền phiếu — mở khối "Phiếu AI điền" ở chi tiết kỹ thuật để xem đúng phiếu.
  if (e.slip) {
    const sv = slipVerdict(e.slip);
    const first = e.slip.attempts[0];
    const openSlip = () => {
      const el = document.getElementById('why-slip') as HTMLDetailsElement;
      if (!el) return;
      el.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    steps.push({
      tone: sv.tone,
      label: sv.label,
      detail: (
        <>
          {e.slip.attempts.length > 1 && first?.errors.length > 0 && (
            <>
              Lượt 1 bị trả lại vì:
              <ul>
                {first.errors.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </>
          )}
          <button type="button" className="lnk" onClick={openSlip}>
            Xem phiếu
          </button>
        </>
      ),
    });
  }
  if (s?.planner_fallback)
    steps.push({
      tone: 'warn',
      label: 'Không chủ đề nào diễn tả đủ câu hỏi',
      detail: 'Dùng luồng cũ: AI chọn bảng và chỉ tiêu trên cả từ điển',
    });
  if (metrics.length)
    steps.push({
      tone: 'ok',
      label: `Chọn chỉ tiêu ${metrics.map((m) => `“${m.label}”`).join(', ')}`,
      detail:
        s?.metric_candidates?.length > 1
          ? `trong ${s.metric_candidates.length} chỉ tiêu gần nghĩa`
          : undefined,
    });
  if (sql)
    steps.push({
      tone: s?.fixes?.length ? 'warn' : 'ok',
      label:
        e.sql_source === 'compiled'
          ? 'Hệ thống ghép SQL từ phiếu'
          : 'AI viết SQL theo kế hoạch',
      detail: s?.fixes?.length ? (
        <>
          Hệ thống tự sửa phiếu:
          <ul>
            {s.fixes.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </>
      ) : undefined,
    });
  if (sql || e.checks.length)
    steps.push({
      tone: keptOdd ? 'warn' : sqlRejects ? 'warn' : 'ok',
      label: sqlRejects
        ? `Kiểm tra — sinh lại ${sqlRejects} lần`
        : 'Kiểm tra — đạt ngay lần đầu',
      detail: e.checks.length ? (
        <ul>
          {e.checks.flatMap((c, i) =>
            c.reasons.map((r, j) => (
              <li key={`${i}-${j}`}>
                {c.step === 'sql_check'
                  ? `SQL lần ${c.attempt}: `
                  : `Kết quả lần ${c.attempt}: `}
                {r}
              </li>
            )),
          )}
        </ul>
      ) : undefined,
    });
  if (sql)
    steps.push({
      tone: e.error ? 'bad' : 'ok',
      label: e.error
        ? 'Chạy truy vấn bị lỗi'
        : `Chạy truy vấn — ${e.row_count.toLocaleString('vi-VN')} dòng`,
      detail: s?.total_ms ? `Cả câu hỏi mất ${seconds(s.total_ms)}` : undefined,
    });
  else if (!e.faq)
    steps.push({
      tone: path.tone === 'bad' ? 'bad' : 'neutral',
      label: path.title,
    });

  // ── chi tiết kỹ thuật
  const times = Object.entries(e.node_times || {}).filter(
    ([k]) => NODE_LABELS[k],
  );
  const maxTime = Math.max(1, ...times.map(([, v]) => v));
  const copy = () =>
    sql &&
    navigator.clipboard
      .writeText(sql)
      .then(() => message.success('Đã chép SQL'));

  return (
    <Panel>
      <Head>
        <div className="t">
          <h2>Vì sao ra kết quả này?</h2>
          {question && <div className="q">“{question}”</div>}
        </div>
        {e.explore_link && (
          <Button
            size="small"
            icon={<CompassOutlined />}
            href={e.explore_link}
            target="_blank"
            rel="noopener"
            title="Mở đúng chỉ tiêu, cách chia và bộ lọc của câu trả lời này ở trang Khám phá"
          >
            Mở trong Khám phá
          </Button>
        )}
        <button type="button" className="x" aria-label="Đóng" onClick={onClose}>
          <CloseOutlined />
        </button>
      </Head>

      <Verdict $tone={path.tone}>
        <span className="ic">{path.icon}</span>
        <div>
          <b>{path.title}</b>
          <span>
            {path.text}
            {pathKey === 'faq' && e.faq && (
              <>
                {' '}
                Câu khớp: “{e.faq.question}” ({percent(e.faq.score)}).{' '}
                <a href="/faq">Mở FAQ</a>
              </>
            )}
          </span>
        </div>
      </Verdict>

      {e.access && (
        <AccessNote role="note" aria-label="Giới hạn theo quyền">
          <EyeOutlined />
          <span>
            {e.access.user.sudo === false
              ? 'Theo quyền của bạn'
              : 'Xem với quyền của'}{' '}
            <b>{e.access.user.label}</b>
            {e.access.user.groups.length > 0 &&
              ` (${e.access.user.groups.join(', ')})`}
            {e.access.denied ? (
              <> — bị từ chối: {e.access.denied}</>
            ) : e.access.scope.length ? (
              <>
                {' '}
                — chỉ tính các dòng có{' '}
                {e.access.scope.map((c, i) => (
                  <span key={i}>
                    {i > 0 && ' và '}
                    <span className="cond">{c}</span>
                  </span>
                ))}
                .
              </>
            ) : (
              <> — chủ đề này không giới hạn dòng với người này.</>
            )}
            <small>
              Giới hạn do hệ thống tự thêm vào SQL theo chính sách của chủ đề —
              AI không thấy, không gỡ được.
            </small>
          </span>
        </AccessNote>
      )}

      {notes.length > 0 && (
        <Notes aria-label="Cần lưu ý">
          {notes.map((n, i) => (
            <li key={i} className={n.bad ? 'bad' : undefined}>
              <WarningOutlined />
              <span>
                {n.text}
                {n.sub && <small>{n.sub}</small>}
              </span>
            </li>
          ))}
        </Notes>
      )}

      {hasRecipe && (
        <Recipe aria-labelledby="why-recipe">
          <header>
            <h3 id="why-recipe">CÁCH TÍNH</h3>
            <div className="sum">{summaryLine}</div>
          </header>
          {metrics.map((m, i) => (
            <div key={m.name || i} className="row">
              <span className="k">
                {i === 0 ? 'Chỉ tiêu' : 'Chỉ tiêu thêm'}
              </span>
              <div className="v">
                <Pill $kind="measure">
                  <span className="tag">123</span>
                  {m.label}
                </Pill>
                <span className="sub">
                  = <code>{m.expr}</code>
                  {m.note ? ` · ${m.note}` : ''}
                </span>
              </div>
            </div>
          ))}
          {groups.length > 0 && (
            <div className="row">
              <span className="k">Chia theo</span>
              <div
                className="v"
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
              >
                {groups.map((g) => (
                  <Pill key={g} $kind="dimension" title={g}>
                    <span className="tag">ABC</span>
                    {lastPart(g)}
                  </Pill>
                ))}
              </div>
            </div>
          )}
          {asked.length > 0 && (
            <div className="row">
              <span className="k">Lọc</span>
              <div className="v">
                {asked.map((v, i) => (
                  <div key={i}>
                    <Pill $kind={v.source === 'time' ? 'time' : 'filter'}>
                      <span
                        className="mono"
                        style={{ fontWeight: 400, opacity: 0.8 }}
                      >
                        {v.column}
                      </span>
                      {OPS[v.op || '='] || v.op} {v.value}
                    </Pill>
                    {(v.phrase || v.note) && (
                      <div className="from">
                        {v.phrase && <>từ “{v.phrase}”</>}
                        {v.note && <> · {v.note}</>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          {defaults.length > 0 && (
            <div className="row">
              <span className="k">Luôn áp</span>
              <div
                className="v"
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
              >
                {defaults.map((d, i) => (
                  <Pill key={i} $kind="filter" className="def" title={d.expr}>
                    {d.label}
                  </Pill>
                ))}
                <span className="sub" style={{ flexBasis: '100%' }}>
                  Điều kiện mặc định — câu hỏi không nói nhưng chỉ tiêu luôn áp
                </span>
              </div>
            </div>
          )}
          {order && (
            <div className="row">
              <span className="k">Sắp xếp</span>
              <div className="v">
                {order === 'desc' ? 'Giảm dần' : 'Tăng dần'}
                {topN ? ` · lấy ${topN} nhóm đầu (gồm cả nhóm bằng số)` : ''}
              </div>
            </div>
          )}
          {plan?.rule && (
            <div className="row">
              <span className="k">Quy tắc</span>
              <div className="v">
                <b style={{ fontWeight: 600 }}>{plan.rule.label}</b>
                <span className="sub">
                  <code>{plan.rule.condition}</code>
                </span>
                {plan.rule.mode === 'entity' ? (
                  plan.rule.verdict ? (
                    <span>
                      Kết luận (hệ thống tự so ngưỡng):{' '}
                      <b>{plan.rule.verdict}</b>
                      {plan.rule.verdict_detail && (
                        <span className="sub">
                          {' '}
                          — {plan.rule.verdict_detail}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="sub">
                      Không kết luận được
                      {plan.rule.verdict_detail
                        ? `: ${plan.rule.verdict_detail}`
                        : ''}
                    </span>
                  )
                ) : (
                  <span className="sub">
                    Đếm các trường hợp “{plan.rule.outcome_true}”
                  </span>
                )}
              </div>
            </div>
          )}
        </Recipe>
      )}

      <section aria-labelledby="why-steps">
        <h3 id="why-steps">CÁC BƯỚC</h3>
        <Steps>
          {steps.map((st, i) => (
            <li key={i}>
              <span
                className={`dot ${st.tone === 'info' ? 'ok' : st.tone}`}
                aria-hidden
              />
              <div>
                <div className="l">{st.label}</div>
                {st.detail && <div className="d">{st.detail}</div>}
              </div>
            </li>
          ))}
        </Steps>
      </section>

      {(sql ||
        e.slip ||
        e.tables.length > 0 ||
        e.documents.length > 0 ||
        times.length > 0 ||
        e.reasoning) && (
        <section aria-labelledby="why-tech">
          <h3 id="why-tech">CHI TIẾT KỸ THUẬT</h3>
          <Tech>
            {e.slip && (
              <Block
                id="why-slip"
                title="Phiếu AI điền"
                meta={
                  e.slip.attempts.length
                    ? `${e.slip.attempts.length} lượt`
                    : 'câu mẫu đã duyệt'
                }
              >
                <SlipLog trace={e.slip} />
              </Block>
            )}
            {sql && (
              <Block
                title="SQL đã chạy"
                meta={e.sql_source === 'compiled' ? 'hệ thống ghép' : 'AI viết'}
              >
                <pre>
                  {sql}
                  <button
                    type="button"
                    className="cp"
                    aria-label="Chép SQL"
                    onClick={copy}
                  >
                    <CopyOutlined />
                  </button>
                </pre>
              </Block>
            )}
            {e.tables.length > 0 && (
              <Block
                title="Bảng dữ liệu và cách nối"
                meta={`${e.tables.length} bảng`}
              >
                <div className="chips">
                  {e.tables.map((t) => (
                    <span key={t.name} className="chip" title={t.name}>
                      {t.label}
                      {t.bridge ? ' · cầu nối' : ''}
                    </span>
                  ))}
                </div>
                {e.joins.map((j) => (
                  <code key={j}>{j}</code>
                ))}
              </Block>
            )}
            {(e.documents.length > 0 || e.examples.length > 0) && (
              <Block
                title="Quy định và câu mẫu đã đọc"
                meta={`${e.documents.length + e.examples.length} mục`}
              >
                {e.documents.map((d, i) => (
                  <div key={`${d.id}-${i}`} className="doc">
                    <div className="top">
                      <a
                        href={`/business-rules?q=${encodeURIComponent(d.title)}`}
                      >
                        {d.title}
                      </a>
                      {d.score != null && (
                        <span className="sc">gần nghĩa {percent(d.score)}</span>
                      )}
                    </div>
                    {d.excerpt && <p>{d.excerpt}</p>}
                  </div>
                ))}
                {e.examples.map((q, i) => (
                  <div key={`ex${i}`} className="doc">
                    <span>Câu mẫu: “{q}”</span>
                  </div>
                ))}
              </Block>
            )}
            {(times.length > 0 || (s?.llm_calls || []).length > 0) && (
              <Block
                title="Thời gian và lượt gọi AI"
                meta={[
                  s?.llm_calls?.length
                    ? `${s.llm_calls.length} lượt gọi AI`
                    : '',
                  s?.total_ms ? seconds(s.total_ms) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                {times.map(([k, ms]) => (
                  <div key={k} className="time">
                    <span>{NODE_LABELS[k]}</span>
                    <i>
                      <b
                        style={{
                          width: `${Math.max(3, (ms / maxTime) * 100)}%`,
                        }}
                      />
                    </i>
                    <span>{seconds(ms)}</span>
                  </div>
                ))}
                {(s?.llm_calls || []).length > 0 && (
                  <span>AI được gọi để: {s.llm_calls.join(' · ')}</span>
                )}
              </Block>
            )}
            {(e.reasoning ||
              (s?.metric_candidates || []).length > 1 ||
              (s?.subject_released || []).length > 0) && (
              <Block title="Suy luận của mô hình">
                {(s?.metric_candidates || []).length > 1 && (
                  <span>
                    Chỉ tiêu gần nghĩa đã xét: {s.metric_candidates.join(' · ')}
                  </span>
                )}
                {(s?.subject_released || []).map((n, i) => (
                  <span key={`rel${i}`}>
                    Điều kiện mặc định của chủ đề: {n}
                  </span>
                ))}
                {e.reasoning && <pre>{e.reasoning}</pre>}
              </Block>
            )}
          </Tech>
        </section>
      )}
    </Panel>
  );
}

export default function AnswerExplanation({
  explanation,
  sql,
}: {
  explanation?: Explanation | null;
  sql?: string;
}) {
  const [visible, setVisible] = useState(false);
  if (!explanation) return null;
  const link = explanation.explore_link;
  const width =
    typeof window !== 'undefined' ? Math.min(560, window.innerWidth) : 560;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 14,
        flexWrap: 'wrap',
      }}
    >
      <Button
        type="link"
        size="small"
        icon={<SearchOutlined />}
        onClick={() => setVisible(true)}
        style={{ padding: 0, fontSize: 12, height: 'auto' }}
      >
        Vì sao ra kết quả này?
      </Button>
      {/* Như "Explore from here" của Looker / "Open in Playground" của Cube: mở câu trả lời thành truy vấn để tự kiểm số. */}
      {link && (
        <Button
          type="link"
          size="small"
          icon={<CompassOutlined />}
          href={link}
          target="_blank"
          rel="noopener"
          title="Mở đúng chỉ tiêu, cách chia và bộ lọc của câu trả lời này ở trang Khám phá"
          style={{ padding: 0, fontSize: 12, height: 'auto' }}
        >
          Mở trong Khám phá
        </Button>
      )}
      <Drawer
        visible={visible}
        onClose={() => setVisible(false)}
        placement="right"
        width={width}
        closable={false}
        destroyOnClose
        bodyStyle={{ padding: '20px 24px 28px', background: '#fff' }}
      >
        <Content e={explanation} sql={sql} onClose={() => setVisible(false)} />
      </Drawer>
    </span>
  );
}
