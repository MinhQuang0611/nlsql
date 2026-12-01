import styled from 'styled-components';
import { K } from './ui';

// Độ nặng của chủ đề — AI phải đọc bao nhiêu trường mỗi lần lập phiếu (API trả `weight`, semantic/views.py). Như Looker
// khuyên Explore chỉ để trường hay hỏi: quá nhiều trường thì model dễ bỏ sót điều kiện, chậm và tốn token. Ngưỡng chỉ là
// gợi ý cho người khai, không chặn gì. Thước: vạch mảnh có hai mốc (nên ≤ good, quá nặng > heavy), phần đã dùng tô theo
// mức — cùng một thước ở dải tóm tắt, màn xem và màn sửa thành phần (đổi ngay khi tick / bỏ tick).
export interface Weight {
  dimensions: number;
  measures: number;
  segments: number;
  chars: number;
  tokens: number;
  good: number;
  heavy: number;
  level: Level;
}

export type Level = 'good' | 'heavy' | 'too_heavy';

export const GOOD = 50;
export const HEAVY = 80;

export const levelOf = (n: number, good = GOOD, heavy = HEAVY): Level =>
  n <= good ? 'good' : n <= heavy ? 'heavy' : 'too_heavy';

export const LEVEL: Record<Level, { fg: string; soft: string; word: string }> =
  {
    good: { fg: K.ok, soft: K.okSoft, word: 'Gọn' },
    heavy: { fg: K.warn, soft: K.warnSoft, word: 'Hơi nặng' },
    too_heavy: { fg: K.bad, soft: K.badSoft, word: 'Quá nặng' },
  };

const Track = styled.div<{ $tone: string }>`
  position: relative;
  height: 6px;
  border-radius: 3px;
  background: #eef0f3;
  overflow: visible;
  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 3px;
    background: ${(p) => p.$tone};
    transition: width 0.24s cubic-bezier(0.23, 1, 0.32, 1);
  }
  .tick {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 1px;
    background: rgba(16, 24, 40, 0.28);
  }
  @media (prefers-reduced-motion: reduce) {
    .fill {
      transition: none;
    }
  }
`;

const Row = styled.div`
  display: grid;
  gap: 6px;
  min-width: 0;
  .line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 12px;
    color: ${K.muted};
    white-space: nowrap;
  }
  .line b {
    font-weight: 600;
  }
  .line .sp {
    flex: 1;
  }
  .scale {
    position: relative;
    height: 12px;
    font-size: 10.5px;
    color: ${K.faint};
    font-variant-numeric: tabular-nums;
  }
  .scale span {
    position: absolute;
    transform: translateX(-50%);
  }
`;

interface MeterProps {
  n: number; // số trường AI đọc
  tokens?: number | null; // ước lượng token của khung chủ đề (chỉ có khi đã lưu)
  good?: number;
  heavy?: number;
  scale?: boolean; // hiện mốc số dưới thước
  label?: string;
  bare?: boolean; // chỉ vẽ thước (ô nhỏ ở dải tóm tắt)
}

/** Thước độ nặng: phần tô = số trường, hai vạch = mốc nên ≤ good và quá nặng > heavy. */
export function WeightMeter({
  n,
  tokens,
  good = GOOD,
  heavy = HEAVY,
  scale = false,
  label,
  bare = false,
}: MeterProps) {
  const level = levelOf(n, good, heavy);
  const max = Math.max(heavy * 1.5, n * 1.08);
  const pct = (x: number) => `${Math.min(100, (x / max) * 100)}%`;
  const tone = LEVEL[level];
  return (
    <Row>
      {!bare && (
      <div className="line">
        <b style={{ color: tone.fg }}>{tone.word}</b>
        <span>
          {label ?? `${n} trường`}
          {tokens ? ` · ~${tokens.toLocaleString('vi-VN')} token` : ''}
        </span>
        <span className="sp" />
        <span>nên ≤ {good}</span>
      </div>
      )}
      <Track
        $tone={tone.fg}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={Math.round(max)}
        aria-valuenow={n}
        aria-label={`AI đọc ${n} trường — ${tone.word.toLowerCase()} (nên ≤ ${good})`}
      >
        <span className="fill" style={{ width: pct(n) }} />
        <span className="tick" style={{ left: pct(good) }} />
        <span className="tick" style={{ left: pct(heavy) }} />
      </Track>
      {scale && (
        <div className="scale" aria-hidden>
          <span style={{ left: pct(good) }}>{good}</span>
          <span style={{ left: pct(heavy) }}>{heavy}</span>
        </div>
      )}
    </Row>
  );
}

/** Chấm màu độ nặng cho danh sách chủ đề. */
export const WeightDot = styled.span<{ $level: Level }>`
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: ${(p) => LEVEL[p.$level].fg};
  box-shadow: 0 0 0 3px ${(p) => LEVEL[p.$level].soft};
`;

/** Một câu khuyên theo mức — dùng ở dải tóm tắt / màn xem. */
export function weightAdvice(n: number, declared: boolean): string {
  const level = levelOf(n);
  if (level === 'good')
    return declared
      ? 'Gọn — AI dễ đọc đủ.'
      : 'Gọn, nhưng danh sách đang tự gợi ý — nên duyệt một lần.';
  return level === 'heavy'
    ? `AI phải đọc ${n} trường — nên bỏ bớt trường ít hỏi để còn ≤ ${GOOD}.`
    : `AI phải đọc ${n} trường — quá nhiều, dễ bỏ sót điều kiện. Bấm “Sửa thành phần” → “Gợi ý gọn”.`;
}
