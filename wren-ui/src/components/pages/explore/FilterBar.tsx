import { useState } from 'react';
import styled from 'styled-components';
import { Input, Select, Switch, Tooltip } from 'antd';
import AutoComplete from 'antd/lib/auto-complete'; // src/import/antd.ts không xuất AutoComplete
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import CaretRightOutlined from '@ant-design/icons/CaretRightOutlined';
import InfoCircleOutlined from '@ant-design/icons/InfoCircleOutlined';
import { getValues } from '@/components/pages/semanticLayer/api';
import { FILTER_OPS, Fields, Flt, Query, Result } from './types';
import { KIND, T } from './theme';

// Thanh bộ lọc trên cùng như Explore của Looker: biểu tượng phễu + ô điều kiện ("Chưa lọc gì" khi trống); gập / mở như
// mục "Filters" của Playground Cube. Mỗi dòng "[trường] [phép so] [giá trị]"; điều kiện mặc định của chủ đề có công tắc.
const Bar = styled.section`
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  > .top {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    border: 0;
    background: none;
    padding: 10px 14px;
    font: inherit;
    text-align: left;
    cursor: pointer;
    border-radius: 8px;
  }
  > .top:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  > .top .car {
    font-size: 10px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  > .top[aria-expanded='true'] .car {
    transform: rotate(90deg);
  }
  > .top .t {
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
  }
  > .top .sum {
    min-width: 0;
    flex: 1;
    font-size: 13px;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  > .top .none {
    flex: 1;
    padding: 4px 10px;
    border: 1px solid ${T.lineSoft};
    border-radius: 6px;
    font-size: 13px;
    color: ${T.text3};
  }
  .body {
    display: grid;
    gap: 8px;
    padding: 2px 14px 14px 38px;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(160px, 220px) 150px minmax(0, 440px) 28px;
    align-items: center;
    gap: 8px;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 600;
    color: ${KIND.dimension.fg};
    background: ${KIND.dimension.bg};
  }
  .field .l {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .field small {
    font-weight: 400;
    color: ${T.text2};
    white-space: nowrap;
  }
  .x {
    appearance: none;
    width: 28px;
    height: 28px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 6px;
    background: none;
    color: ${T.text3};
    cursor: pointer;
  }
  .x:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .x:focus-visible {
    outline: 2px solid ${T.brand};
  }
  .seg {
    display: grid;
    grid-template-columns: minmax(0, auto) 28px;
    justify-content: start;
    align-items: center;
    gap: 8px;
  }
  .seg .chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 12px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
    background: ${KIND.filter.bg};
  }
  .seg small {
    font-weight: 400;
    color: ${T.text2};
  }
  .def {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    min-height: 32px;
    font-size: 13px;
    color: ${T.text2};
  }
  .def b {
    color: ${T.text};
    font-weight: 600;
  }
  .def .off {
    text-decoration: line-through;
    color: ${T.text3};
  }
  .hint {
    font-size: 12px;
    color: ${T.text3};
  }
  @media (max-width: 760px) {
    .body {
      padding-left: 14px;
    }
    .row {
      grid-template-columns: minmax(0, 1fr) 28px;
    }
    .row > :nth-child(2),
    .row > :nth-child(3) {
      grid-column: 1 / span 1;
    }
  }
`;

interface Props {
  domain: string;
  fields: Fields | null;
  query: Query;
  result: Result | null;
  onChange: (patch: Partial<Query>) => void;
}

export default function FilterBar({ domain, fields, query, result, onChange }: Props) {
  const [open, setOpen] = useState(true);
  const [values, setValues] = useState<Record<string, string[]>>({});

  const table = (name: string) => fields?.tables.find((t) => t.name === name);
  const column = (t: string, c: string) => table(t)?.columns.find((x) => x.name === c);

  const loadValues = (f: Flt) => {
    const key = `${f.table}.${f.column}`;
    if (values[key] || column(f.table, f.column)?.pii) return; // không gợi ý giá trị của cột thông tin cá nhân
    setValues((v) => ({ ...v, [key]: [] }));
    getValues(domain, f.table, f.column, { limit: 50 })
      .then((r) => setValues((v) => ({ ...v, [key]: r.values.filter((x) => x.value !== null).map((x) => String(x.value)) })))
      .catch(() => undefined);
  };

  const patch = (i: number, p: Partial<Flt>) => {
    const filters = query.filters.slice();
    filters[i] = { ...filters[i], ...p };
    onChange({ filters });
  };

  const subject = fields?.subject;
  const hasDefaults = !!subject && subject.defaults.length > 0;
  const states = (query.apply_defaults && result?.subject?.enabled ? result.subject.states : []) || [];
  const allTalked = states.length > 0 && states.every((x) => x.state === 'talked');
  const by = (st: string) => states.filter((x) => x.state === st).map((x) => x.label);
  const defaultNote = !query.apply_defaults
    ? 'đang tắt, tính trên mọi dòng'
    : !states.length
    ? 'áp khi chạy'
    : allTalked
    ? 'tự bỏ vì đang lọc hoặc chia nhóm theo cột này'
    : [
        by('applied').length && `áp cho ${by('applied').join(', ')}`,
        by('own').length && `${by('own').join(', ')} tự lọc sẵn`,
        by('exempt').length && `${by('exempt').join(', ')} được miễn`,
        by('talked').length && `bỏ cho ${by('talked').join(', ')}`,
      ]
        .filter(Boolean)
        .join(' · ');

  const n = query.filters.length + query.segments.length;
  const summary = [
    hasDefaults && query.apply_defaults ? `${subject?.defaults.join(', ')} (mặc định)` : null,
    ...query.segments.map((s) => table(s.table)?.filters.find((f) => f.name === s.filter)?.label || s.filter),
    ...query.filters.map((f) => column(f.table, f.column)?.label || f.column),
  ].filter(Boolean);

  return (
    <Bar aria-label="Bộ lọc">
      <button type="button" className="top" aria-expanded={open} onClick={() => setOpen(!open)}>
        <CaretRightOutlined className="car" />
        <FilterOutlined style={{ color: T.text2 }} />
        <span className="t">Bộ lọc{n ? ` (${n})` : ''}</span>
        {summary.length ? (
          <span className="sum">{open ? '' : summary.join(' · ')}</span>
        ) : (
          <span className="none">Chưa lọc gì</span>
        )}
      </button>
      {open && (hasDefaults || n > 0) && (
        <div className="body">
          {hasDefaults && (
            <div className="def">
              <Switch
                size="small"
                checked={query.apply_defaults}
                aria-label="Áp điều kiện mặc định của chủ đề"
                onChange={(v) => onChange({ apply_defaults: v })}
              />
              <span>
                Mặc định của chủ đề <b>{subject?.label}</b>:{' '}
                <span className={query.apply_defaults && !allTalked ? undefined : 'off'}>{subject?.defaults.join(', ')}</span>
              </span>
              <span>— {defaultNote}</span>
              {query.apply_defaults && result?.subject?.notes.length ? (
                <Tooltip
                  overlayStyle={{ maxWidth: 420 }}
                  title={
                    <div>
                      Giống chatbot: tự bỏ khi lọc / chia nhóm theo cột của điều kiện, khi chỉ tiêu được miễn hoặc tự lọc cột
                      đó.
                      <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                        {result.subject.notes.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  }
                >
                  <InfoCircleOutlined aria-label="Vì sao" />
                </Tooltip>
              ) : null}
            </div>
          )}
          {query.segments.map((s, i) => {
            const f = table(s.table)?.filters.find((x) => x.name === s.filter);
            return (
              <div className="seg" key={`${s.table}.${s.filter}`}>
                <span className="chip" title={f?.expr}>
                  <FilterOutlined style={{ fontSize: 11, color: T.text2 }} />
                  {f?.label || s.filter} <small>{table(s.table)?.label}</small>
                </span>
                <button
                  type="button"
                  className="x"
                  aria-label={`Bỏ điều kiện ${f?.label || s.filter}`}
                  onClick={() => onChange({ segments: query.segments.filter((_, j) => j !== i) })}
                >
                  <CloseOutlined />
                </button>
              </div>
            );
          })}
          {query.filters.map((f, i) => {
            const col = column(f.table, f.column);
            const op = FILTER_OPS.find((o) => o.value === f.op) || FILTER_OPS[0];
            const opts = (values[`${f.table}.${f.column}`] || []).map((v) => ({ value: v }));
            const name = col?.label || f.column;
            return (
              <div className="row" key={`${f.table}.${f.column}.${i}`}>
                <span className="field" title={`${f.table}.${f.column}`}>
                  <span className="l">{name}</span>
                  <small>{table(f.table)?.label}</small>
                </span>
                <Select
                  aria-label={`Phép so cho ${name}`}
                  value={f.op}
                  options={FILTER_OPS.map((o) => ({ value: o.value, label: o.label }))}
                  onChange={(v) => {
                    const next = FILTER_OPS.find((o) => o.value === v);
                    patch(i, { op: v, values: next?.none ? [] : next?.multi ? f.values : f.values.slice(0, 1) });
                  }}
                />
                {op.none ? (
                  <span />
                ) : op.multi ? (
                  <Select
                    mode="tags"
                    aria-label={`Giá trị lọc ${name}`}
                    placeholder={op.text ? 'gõ chữ cần tìm rồi Enter' : 'chọn hoặc gõ giá trị'}
                    value={f.values}
                    options={op.text ? [] : opts}
                    open={op.text ? false : undefined}
                    tokenSeparators={[',']}
                    onFocus={() => !op.text && loadValues(f)}
                    onChange={(v: string[]) => patch(i, { values: v })}
                  />
                ) : (
                  <AutoComplete
                    options={opts}
                    value={f.values[0] || ''}
                    filterOption={(input, o) => String(o?.value || '').toLowerCase().includes(input.toLowerCase())}
                    onFocus={() => loadValues(f)}
                    onChange={(v: string) => patch(i, { values: v === '' ? [] : [v] })}
                  >
                    <Input aria-label={`Giá trị lọc ${name}`} placeholder="giá trị" />
                  </AutoComplete>
                )}
                <button
                  type="button"
                  className="x"
                  aria-label={`Bỏ bộ lọc ${name}`}
                  onClick={() => onChange({ filters: query.filters.filter((_, j) => j !== i) })}
                >
                  <CloseOutlined />
                </button>
              </div>
            );
          })}
          {!n && <div className="hint">Thêm bộ lọc: rê chuột vào một trường ở panel bên phải rồi bấm biểu tượng phễu.</div>}
        </div>
      )}
    </Bar>
  );
}
