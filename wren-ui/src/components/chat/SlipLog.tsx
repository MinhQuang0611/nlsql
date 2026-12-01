import { ReactNode, useState } from 'react';
import { message } from 'antd';
import styled from 'styled-components';
import CopyOutlined from '@ant-design/icons/CopyOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import SafetyCertificateOutlined from '@ant-design/icons/SafetyCertificateOutlined';
import { KIND, T } from '@/components/pages/explore/theme';

// Nhật ký phiếu trong "Vì sao ra kết quả này?" — như tab JSON Query cạnh SQL ở Playground của Cube: đúng phiếu AI ghi
// (trước khi hệ thống kiểm, dịch thời gian, áp phạm vi mặc định), từng lượt, kèm lỗi hệ thống trả lại. Mỗi dòng mang tên
// ô gốc của mẫu phiếu (measures, filters…) để đối chiếu với SQL bên dưới.

export interface SlipMember {
  label: string;
  column?: string | null;
  kind: 'measure' | 'dimension';
  table?: string;
}

export interface SlipTrace {
  view?: string | null;
  attempts: { slip: Record<string, any>; errors: string[] }[];
  example_id?: number | null;
  example_query?: Record<string, any> | null;
  members?: Record<string, SlipMember>;
}

export const Pill = styled.span<{
  $kind: 'measure' | 'dimension' | 'time' | 'filter';
}>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  width: fit-content;
  padding: 2px 9px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  color: ${(p) => (p.$kind === 'filter' ? T.text : KIND[p.$kind].fg)};
  background: ${(p) => KIND[p.$kind].bg};
  overflow-wrap: anywhere;
  .tag {
    font-family: ${T.mono};
    font-size: 10px;
    font-weight: 700;
    opacity: 0.7;
  }
  &.def {
    background: none;
    box-shadow: inset 0 0 0 1px ${T.line};
    color: ${T.text2};
  }
`;

const WARN = { fg: '#8a4b00', bg: '#fef7e0', line: '#fbe2a1', ink: '#5f3a00' };

// Nghĩa từng ô của mẫu phiếu (agents/view_planner.py _query_model) — đúng thứ tự ô AI điền.
const FIELDS: Record<string, string> = {
  measures: 'chỉ tiêu',
  dimensions: 'chia theo / cột hiện',
  filters: 'lọc',
  segment: 'quy tắc',
  segment_mode: 'cách dùng quy tắc',
  time_dimension: 'cột ngày',
  date_range: 'khoảng ngày',
  granularity: 'chia theo thời gian',
  period_range: 'thời gian theo lịch',
  period_by: 'chia theo năm / kỳ',
  calc: 'phép tính',
  calc_of: 'tính tỉ trọng của',
  calc_phrase: 'cụm đòi phép tính',
  order: 'xếp hạng',
  top_n: 'lấy mấy nhóm',
  rank_phrase: 'cụm đòi xếp hạng',
  evidence: 'căn cứ',
  all_scope: 'tính toàn bộ',
  all_scope_phrase: 'cụm nói toàn bộ',
  not_in_view: 'không có trong chủ đề',
  clarification: 'hỏi lại',
  clarification_options: 'các cách hiểu',
  reason: 'lý do AI ghi',
};

const OPS: Record<string, string> = {
  '=': '=',
  '!=': '≠',
  '>': '>',
  '>=': '≥',
  '<': '<',
  '<=': '≤',
  contains: 'chứa',
};

const WORDS: Record<string, string> = {
  percent_of_total: 'tỉ trọng % trên tổng',
  change_vs_previous: 'chênh lệch so với kỳ trước',
  desc: 'cao nhất trước',
  asc: 'thấp nhất trước',
  year: 'theo từng năm',
  semester: 'theo từng học kỳ',
  day: 'theo ngày',
  week: 'theo tuần',
  month: 'theo tháng',
  quarter: 'theo quý',
  count: 'đếm / liệt kê',
  entity: 'hỏi về một đối tượng',
};

const Root = styled.div`
  display: grid;
  gap: 10px;
  min-width: 0;
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .bar .spacer {
    flex: 1;
  }
  .bar .meta {
    font-size: 12.5px;
    color: ${T.text3};
  }
  .from {
    font-size: 12.5px;
    color: ${T.text3};
  }
`;

// Hai nút bật / tắt cùng kiểu (lượt phiếu, cách xem).
const Seg = styled.div`
  display: inline-flex;
  padding: 2px;
  gap: 2px;
  border-radius: 8px;
  background: #f1f3f4;
  button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 10px;
    border: 0;
    border-radius: 6px;
    background: none;
    font-size: 12.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
    transition:
      background-color 0.15s ${T.ease},
      color 0.15s ${T.ease};
  }
  button:hover {
    color: ${T.text};
  }
  button[aria-pressed='true'] {
    background: ${T.panel};
    color: ${T.text};
    box-shadow:
      0 0 0 1px ${T.line},
      0 1px 2px rgba(32, 33, 36, 0.06);
  }
  button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .mark {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }
  .mark.ok {
    background: #1e8e3e;
  }
  .mark.warn {
    background: #e37400;
  }
`;

const Copy = styled.button`
  appearance: none;
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: ${T.panel};
  box-shadow: 0 0 0 1px ${T.line};
  color: ${T.text2};
  cursor: pointer;
  &:hover {
    color: ${T.text};
    background: ${T.hover};
  }
  &:focus-visible {
    outline: 2px solid ${T.brand};
  }
`;

const Returned = styled.div`
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: ${WARN.bg};
  box-shadow: inset 0 0 0 1px ${WARN.line};
  color: ${WARN.ink};
  font-size: 13px;
  .anticon {
    margin-top: 3px;
    color: ${WARN.fg};
  }
  b {
    display: block;
    font-weight: 600;
    color: ${WARN.fg};
  }
  ul {
    margin: 2px 0 0;
    padding-left: 18px;
  }
`;

const Golden = styled.div`
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #e6f4ea;
  box-shadow: inset 0 0 0 1px #b7e1c3;
  color: #0d652d;
  font-size: 13px;
  .anticon {
    margin-top: 3px;
  }
`;

// Phiếu dạng biểu mẫu: tên ô gốc (chữ đơn cách) + nghĩa bên trái, giá trị AI ghi bên phải.
const Form = styled.dl`
  margin: 0;
  border-radius: 10px;
  background: ${T.panel};
  box-shadow: 0 0 0 1px ${T.line};
  overflow: hidden;
  .r {
    display: grid;
    grid-template-columns: 128px minmax(0, 1fr);
    gap: 12px;
    padding: 9px 12px;
  }
  .r + .r {
    border-top: 1px dashed ${T.lineSoft};
  }
  dt {
    min-width: 0;
  }
  dt code {
    display: block;
    font-family: ${T.mono};
    font-size: 12px;
    font-weight: 600;
    color: ${T.text};
  }
  dt span {
    display: block;
    font-size: 11.5px;
    color: ${T.text3};
    line-height: 1.4;
  }
  dd {
    margin: 0;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 6px;
    font-size: 13px;
    color: ${T.text};
  }
  dd .stack {
    display: grid;
    gap: 6px;
    flex-basis: 100%;
  }
  dd .quote {
    color: ${T.text2};
  }
  dd .raw {
    font-family: ${T.mono};
    font-size: 12px;
    color: ${T.text2};
  }
  @media (max-width: 480px) {
    .r {
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
  }
`;

const Json = styled.pre`
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f8f9fa;
  box-shadow: inset 0 0 0 1px ${T.lineSoft};
  font-family: ${T.mono};
  font-size: 12px;
  line-height: 1.6;
  color: ${T.text};
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 360px;
  overflow: auto;
`;

function memberPill(
  name: string,
  members: Record<string, SlipMember>,
  kind?: 'measure' | 'dimension' | 'time',
) {
  const m = members[name];
  const k = kind || m?.kind || 'dimension';
  const title = [name, m?.column, m?.table].filter(Boolean).join(' · ');
  return (
    <Pill key={name} $kind={k} title={title}>
      {k !== 'time' && (
        <span className="tag">{k === 'measure' ? '123' : 'ABC'}</span>
      )}
      {m?.label || name}
    </Pill>
  );
}

const show = (x: any) =>
  Array.isArray(x)
    ? x.join(', ')
    : typeof x === 'object'
      ? JSON.stringify(x)
      : String(x);

function value(
  key: string,
  x: any,
  members: Record<string, SlipMember>,
): ReactNode {
  switch (key) {
    case 'measures':
      return (x as string[]).map((n) => memberPill(n, members, 'measure'));
    case 'dimensions':
      return (x as string[]).map((n) => memberPill(n, members));
    case 'calc_of':
      return memberPill(x, members);
    case 'time_dimension':
      return memberPill(x, members, 'time');
    case 'filters':
      return (
        <div className="stack">
          {(x as any[]).map((f, i) => (
            <div key={i}>
              <Pill $kind="filter" title={f.member}>
                {members[f.member]?.label || f.member}{' '}
                <span style={{ color: T.text2 }}>{OPS[f.op] || f.op}</span>{' '}
                {show(f.value)}
              </Pill>
              {f.phrase && <div className="from">từ “{f.phrase}”</div>}
            </div>
          ))}
        </div>
      );
    case 'period_range':
    case 'date_range':
      return (Array.isArray(x) ? x : [x]).map((p: string) => (
        <Pill key={p} $kind="time">
          “{p}”
        </Pill>
      ));
    case 'evidence':
      return (
        <div className="stack">
          {(x as any[]).map((e, i) => (
            <span key={i}>
              “{e.phrase}” →{' '}
              {e.member ? members[e.member]?.label || e.member : 'không có'}
            </span>
          ))}
        </div>
      );
    case 'not_in_view':
    case 'clarification_options':
      return (x as string[]).map((p) => (
        <Pill key={p} $kind="filter" className="def">
          {p}
        </Pill>
      ));
    case 'all_scope':
      return <span>có</span>;
    case 'reason':
    case 'calc_phrase':
    case 'rank_phrase':
    case 'all_scope_phrase':
    case 'clarification':
      return <span className="quote">“{String(x)}”</span>;
    default:
      return (
        <span>
          {WORDS[String(x)] ? (
            <>
              <span className="raw">{show(x)}</span> · {WORDS[String(x)]}
            </>
          ) : (
            show(x)
          )}
        </span>
      );
  }
}

function SlipForm({
  slip,
  members,
}: {
  slip: Record<string, any>;
  members: Record<string, SlipMember>;
}) {
  const keys = [
    ...Object.keys(FIELDS).filter((k) => k in slip),
    ...Object.keys(slip).filter((k) => !(k in FIELDS)),
  ];
  if (!keys.length) return <span className="from">Phiếu trống.</span>;
  return (
    <Form>
      {keys.map((k) => (
        <div key={k} className="r">
          <dt>
            <code>{k}</code>
            {FIELDS[k] && <span>{FIELDS[k]}</span>}
          </dt>
          <dd>{value(k, slip[k], members)}</dd>
        </div>
      ))}
    </Form>
  );
}

export function slipVerdict(t: SlipTrace): {
  tone: 'ok' | 'warn';
  label: string;
} {
  const n = t.attempts.length;
  const last = t.attempts[n - 1];
  if (!n)
    return {
      tone: 'ok',
      label: 'Dùng phiếu của câu mẫu đã duyệt — AI không điền',
    };
  if (last.errors.length)
    return { tone: 'warn', label: 'AI điền phiếu — sau lượt sửa vẫn còn lỗi' };
  if (n === 1)
    return { tone: 'ok', label: 'AI điền phiếu — đạt ngay lượt đầu' };
  return {
    tone: 'warn',
    label: `AI điền phiếu — lượt 1 bị trả lại, lượt ${n} đạt`,
  };
}

export default function SlipLog({ trace }: { trace: SlipTrace }) {
  const attempts = trace.attempts || [];
  const members = trace.members || {};
  const [pick, setPick] = useState(Math.max(0, attempts.length - 1));
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const current = attempts[pick];
  const slip = current ? current.slip : trace.example_query || {};
  const last = pick === attempts.length - 1;
  const copy = () =>
    navigator.clipboard
      .writeText(JSON.stringify(slip, null, 2))
      .then(() => message.success('Đã chép phiếu (JSON)'));

  return (
    <Root>
      <div className="bar">
        {attempts.length > 1 ? (
          <Seg role="group" aria-label="Lượt điền phiếu">
            {attempts.map((a, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={i === pick}
                onClick={() => setPick(i)}
              >
                <span className={`mark ${a.errors.length ? 'warn' : 'ok'}`} />
                Lượt {i + 1}
                {a.errors.length ? ' · bị trả lại' : ' · dùng'}
              </button>
            ))}
          </Seg>
        ) : (
          <span className="meta">
            {attempts.length
              ? `Chủ đề ${trace.view || ''} · 1 lượt`
              : `Câu mẫu #${trace.example_id}`}
          </span>
        )}
        <span className="spacer" />
        <Seg role="group" aria-label="Cách xem phiếu">
          <button
            type="button"
            aria-pressed={mode === 'form'}
            onClick={() => setMode('form')}
          >
            Phiếu
          </button>
          <button
            type="button"
            aria-pressed={mode === 'json'}
            onClick={() => setMode('json')}
          >
            JSON
          </button>
        </Seg>
        <Copy
          type="button"
          aria-label="Chép phiếu dạng JSON"
          title="Chép JSON"
          onClick={copy}
        >
          <CopyOutlined />
        </Copy>
      </div>

      {!attempts.length && (
        <Golden>
          <SafetyCertificateOutlined />
          <span>
            Câu hỏi trùng câu mẫu đã duyệt #{trace.example_id} nên dùng đúng
            phiếu của câu mẫu, AI không điền lại.
          </span>
        </Golden>
      )}
      {current && current.errors.length > 0 && (
        <Returned>
          <WarningOutlined />
          <div>
            <b>
              {last
                ? 'Sau lượt sửa vẫn còn lỗi — đã ghi vào “Cần lưu ý”'
                : 'Hệ thống trả lại phiếu này cho AI sửa vì:'}
            </b>
            <ul>
              {current.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        </Returned>
      )}

      {mode === 'form' ? (
        <SlipForm slip={slip} members={members} />
      ) : (
        <Json>{JSON.stringify(slip, null, 2)}</Json>
      )}
    </Root>
  );
}
