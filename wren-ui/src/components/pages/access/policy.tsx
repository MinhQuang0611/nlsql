import styled from 'styled-components';
import { Tooltip } from 'antd';
import { K } from '@/components/pages/knowledgeBase/ui';

// Chính sách quyền của một chủ đề — đúng khuôn access_policy của view Cube (semantic/access.py):
//   - group / groups ("*" = mọi nhóm)
//   - member_level: includes / excludes ("*" hoặc danh sách thành phần "Bảng.cột" / tên chỉ tiêu)
//   - row_level.filters: [{member, operator, values}] — giá trị "{ securityContext.ten }" lấy theo người hỏi

export interface RowFilter {
  member: string;
  operator: string;
  values?: (string | number)[];
}

export interface Policy {
  group?: string;
  groups?: string[];
  member_level?: {
    includes?: '*' | string[];
    excludes?: '*' | string[];
  } | null;
  row_level?: { filters?: RowFilter[] } | null;
}

// phép so của Cube → chữ
export const OPERATORS: Record<string, string> = {
  equals: '=',
  notEquals: '≠',
  contains: 'chứa',
  notContains: 'không chứa',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  set: 'có giá trị',
  notSet: 'để trống',
};
export const NO_VALUE = new Set(['set', 'notSet']);
const TEMPLATE = /^\{\s*securityContext\.([A-Za-z_][A-Za-z0-9_]*)\s*\}$/;

export const attrOf = (v: unknown) =>
  typeof v === 'string' ? v.trim().match(TEMPLATE)?.[1] ?? null : null;
export const attrValue = (name: string) => `{ securityContext.${name} }`;
export const groupsOf = (p: Policy) => p.groups ?? (p.group ? [p.group] : []);

/** Các chính sách khớp một nhóm (null = "nhóm khác": chỉ chính sách "*"). */
export const matchingFor = (policies: Policy[], group: string | null) =>
  policies.filter((p) => {
    const g = groupsOf(p);
    return g.includes('*') || (group !== null && g.includes(group));
  });

export const allRows = (p: Policy) => !(p.row_level?.filters || []).length;

export type FieldScope =
  | { kind: 'all' }
  | { kind: 'except'; members: string[] }
  | { kind: 'only'; members: string[] }
  | { kind: 'none' };

export function fieldScope(p: Policy): FieldScope {
  const ml = p.member_level;
  if (!ml) return { kind: 'all' };
  if (ml.excludes === '*') return { kind: 'none' };
  const exc = Array.isArray(ml.excludes) ? ml.excludes : [];
  if (ml.includes === undefined || ml.includes === '*')
    return exc.length ? { kind: 'except', members: exc } : { kind: 'all' };
  return { kind: 'only', members: ml.includes.filter((m) => !exc.includes(m)) };
}

// ── YAML đúng khuôn Cube (chỉ để xem / trình bày) ──
const q = (s: string) => (/^[A-Za-z0-9_.]+$/.test(s) ? s : JSON.stringify(s));
export function toYaml(policies: Policy[]): string {
  const out = ['access_policy:'];
  if (!policies.length)
    return 'access_policy: []  # chưa khai — không giới hạn';
  policies.forEach((p) => {
    const g = groupsOf(p);
    out.push(
      g.length === 1
        ? `  - group: ${q(g[0])}`
        : `  - groups: [${g.map(q).join(', ')}]`,
    );
    const ml = p.member_level;
    if (ml) {
      out.push('    member_level:');
      (['includes', 'excludes'] as const).forEach((k) => {
        const v = ml[k];
        if (v === undefined) return;
        if (v === '*') out.push(`      ${k}: "*"`);
        else {
          out.push(`      ${k}:`);
          v.forEach((m) => out.push(`        - ${q(m)}`));
        }
      });
    }
    const flts = p.row_level?.filters || [];
    if (flts.length) {
      out.push('    row_level:', '      filters:');
      flts.forEach((f) => {
        out.push(`        - member: ${q(f.member)}`);
        out.push(`          operator: ${f.operator}`);
        if (!NO_VALUE.has(f.operator))
          out.push(
            `          values: [${(f.values || []).map((v) => JSON.stringify(v)).join(', ')}]`,
          );
      });
    }
  });
  return out.join('\n');
}

// ── hiển thị thành câu ──
export const Var = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px dashed #fdb022;
  background: #fffaeb;
  color: #93370d;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  code {
    font-family: ${K.mono};
    font-size: 11.5px;
  }
`;

export const Field = styled.span`
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 500;
  color: ${K.ink};
  .tb {
    font-weight: 400;
    font-size: 12.5px;
    color: ${K.muted};
  }
`;

const Op = styled.span`
  font-size: 12.5px;
  color: ${K.ink2};
  border: 1px solid ${K.line};
  border-radius: 6px;
  padding: 0 7px;
  line-height: 22px;
  background: #fff;
`;

const Val = styled.span`
  font-size: 12.5px;
  font-weight: 500;
  line-height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid #d0d5dd;
  background: #fff;
  font-variant-numeric: tabular-nums;
`;

export type Labeler = (member: string) => { field: string; table?: string };

export function ValueToken({ v }: { v: string | number }) {
  const a = attrOf(v);
  if (a)
    return (
      <Tooltip title={`Lấy theo người hỏi: ${attrValue(a)}`}>
        <Var>
          {a} <span style={{ opacity: 0.75 }}>của người hỏi</span>
        </Var>
      </Tooltip>
    );
  return <Val>{String(v)}</Val>;
}

export function FilterSentence({ f, label }: { f: RowFilter; label: Labeler }) {
  const l = label(f.member);
  return (
    <span className="cond">
      <Field>
        {l.table && <span className="tb">{l.table} ›</span>}
        {l.field}
      </Field>
      <Op>{OPERATORS[f.operator] || f.operator}</Op>
      {!NO_VALUE.has(f.operator) &&
        (f.values || []).map((v, i) => <ValueToken key={i} v={v} />)}
    </span>
  );
}

export const Lines = styled.div`
  display: grid;
  gap: 8px;
  .ln {
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr);
    gap: 10px;
    align-items: start;
  }
  .ln > .k {
    font-size: 12px;
    font-weight: 500;
    color: ${K.muted};
    line-height: 24px;
  }
  .ln > .v {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    min-width: 0;
    font-size: 13.5px;
    line-height: 24px;
  }
  .cond {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .or {
    font-size: 11px;
    font-weight: 600;
    color: ${K.blue};
    background: ${K.blueSoft};
    border-radius: 4px;
    padding: 0 6px;
    line-height: 18px;
  }
  .all {
    color: ${K.ok};
    font-weight: 500;
  }
  .lim {
    color: ${K.ink2};
  }
  .mchip {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: #f2f4f7;
    color: ${K.ink2};
    font-size: 12px;
  }
  .more {
    font-size: 12px;
    color: ${K.muted};
  }
`;

/** Hai dòng "Trường / Dòng" của một chính sách. */
export function PolicyLines({
  p,
  label,
  memberLabel,
  max = 6,
}: {
  p: Policy;
  label: Labeler;
  memberLabel: (m: string) => string;
  max?: number;
}) {
  const fs = fieldScope(p);
  const flts = p.row_level?.filters || [];
  const list = (ms: string[]) => (
    <>
      {ms.slice(0, max).map((m) => (
        <span key={m} className="mchip">
          {memberLabel(m)}
        </span>
      ))}
      {ms.length > max && (
        <Tooltip title={ms.slice(max).map(memberLabel).join(', ')}>
          <span className="more">+{ms.length - max}</span>
        </Tooltip>
      )}
    </>
  );
  return (
    <Lines>
      <div className="ln">
        <span className="k">Trường</span>
        <span className="v">
          {fs.kind === 'all' && <span className="all">Mọi trường</span>}
          {fs.kind === 'none' && <span className="lim">Không trường nào</span>}
          {fs.kind === 'except' && (
            <>
              <span className="lim">Mọi trường, trừ</span>
              {list(fs.members)}
            </>
          )}
          {fs.kind === 'only' && (
            <>
              <span className="lim">Chỉ</span>
              {list(fs.members)}
            </>
          )}
        </span>
      </div>
      <div className="ln">
        <span className="k">Dòng</span>
        <span className="v">
          {!flts.length ? (
            <span className="all">Mọi dòng</span>
          ) : (
            flts.map((f, i) => (
              <span key={i} className="cond">
                {i > 0 && <span className="or">VÀ</span>}
                <FilterSentence f={f} label={label} />
              </span>
            ))
          )}
        </span>
      </div>
    </Lines>
  );
}

// Màu theo NHÓM, cố định theo tên (màu đi theo thực thể, không theo thứ tự): cùng một nhóm cùng một màu ở mọi trang.
// Tránh đỏ (thương hiệu / nút chính), hổ phách (dành cho "người hỏi" / securityContext) và xanh lá (trạng thái ổn).
const GROUP_TONES = [
  { bg: '#ecfdff', line: '#a5f0fc', ink: '#0e7090' }, // lam
  { bg: '#f0fdf9', line: '#99f6e0', ink: '#107569' }, // xanh ngọc
  { bg: '#f4f3ff', line: '#d9d6fe', ink: '#5925dc' }, // tím
  { bg: '#fdf2fa', line: '#fcceee', ink: '#c11574' }, // hồng
  { bg: '#eef4ff', line: '#c7d7fe', ink: '#3538cd' }, // chàm
  { bg: '#eff8ff', line: '#b2ddff', ink: '#175cd3' }, // xanh dương
];
export function groupTone(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return GROUP_TONES[h % GROUP_TONES.length];
}

export const GroupChip = styled.span<{ $any?: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid
    ${(p) => (p.$any ? '#d0d5dd' : groupTone(String(p.children)).line)};
  background: ${(p) => (p.$any ? '#fff' : groupTone(String(p.children)).bg)};
  color: ${(p) => (p.$any ? K.ink2 : groupTone(String(p.children)).ink)};
  font-size: 12.5px;
  font-weight: 500;
  font-family: ${K.mono};
  white-space: nowrap;
`;

/** Nút chọn kiểu viên — cùng kiểu thanh chọn ở đầu các trang quản trị (AdminShell .seg). */
export const Segmented = styled.div`
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid ${K.line};
  border-radius: 999px;
  background: #fff;
  max-width: 100%;
  overflow-x: auto;
  button {
    appearance: none;
    height: 28px;
    padding: 0 14px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${K.ink2};
    white-space: nowrap;
    cursor: pointer;
    transition:
      background 0.12s cubic-bezier(0.23, 1, 0.32, 1),
      color 0.12s cubic-bezier(0.23, 1, 0.32, 1);
  }
  button:hover {
    color: ${K.ink};
    background: #f3f4f6;
  }
  button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
    font-weight: 600;
  }
  button:focus-visible {
    outline: 2px solid ${K.brand};
    outline-offset: 1px;
  }
`;

// ── phạm vi của một người, đọc thẳng từ chính sách (ai thấy gì — cho danh sách người dùng / xem trước) ──
export interface ScopeSubject {
  name: string;
  label: string;
  access_policy?: Policy[];
}

export interface ScopeSummary {
  subjects: number; // số chủ đề vào được
  total: number;
  rows: 'all' | 'filtered' | 'none'; // mọi dòng ở mọi chủ đề vào được / có chủ đề bị lọc dòng / không vào chủ đề nào
  hidden: number; // số trường bị ẩn nhiều nhất trong một chủ đề
  missing: string[]; // thuộc tính chính sách cần mà người này chưa có
  by: string[]; // thuộc tính mà bộ lọc dòng dùng (don_vi…)
}

export function scopeOf(
  groups: string[],
  attributes: Record<string, unknown>,
  subjects: ScopeSubject[],
): ScopeSummary {
  let n = 0;
  let filtered = false;
  let hidden = 0;
  const missing = new Set<string>();
  const by = new Set<string>();
  subjects.forEach((s) => {
    const pols = s.access_policy || [];
    if (!pols.length) {
      n += 1;
      return;
    }
    const match = pols.filter((p) =>
      groupsOf(p).some((g) => g === '*' || groups.includes(g)),
    );
    if (!match.length) return;
    n += 1;
    if (!match.some(allRows)) {
      filtered = true;
      match
        .flatMap((p) => p.row_level?.filters || [])
        .flatMap((f) => f.values || [])
        .map(attrOf)
        .forEach((k) => {
          if (k) by.add(k);
          const v = k ? attributes?.[k] : undefined;
          if (
            k &&
            (v === undefined || v === '' || (Array.isArray(v) && !v.length))
          )
            missing.add(k);
        });
    }
    const fs = match.map(fieldScope);
    if (!fs.some((f) => f.kind === 'all')) {
      const ex = fs.find((f) => f.kind === 'except');
      if (ex && ex.kind === 'except')
        hidden = Math.max(hidden, ex.members.length);
    }
  });
  return {
    subjects: n,
    total: subjects.length,
    rows: n === 0 ? 'none' : filtered ? 'filtered' : 'all',
    hidden,
    missing: Array.from(missing),
    by: Array.from(by),
  };
}

export const groupLabel = (g: string) => (g === '*' ? 'mọi nhóm' : g);
