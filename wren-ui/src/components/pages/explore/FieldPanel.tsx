import { useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Spin, Tooltip } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import CaretRightOutlined from '@ant-design/icons/CaretRightOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import InfoCircleOutlined from '@ant-design/icons/InfoCircleOutlined';
import ClockCircleOutlined from '@ant-design/icons/ClockCircleOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import TableOutlined from '@ant-design/icons/TableOutlined';
import AppstoreOutlined from '@ant-design/icons/AppstoreOutlined';
import {
  Dim,
  FieldColumn,
  FieldTable,
  Fields,
  GRAINS,
  Grain,
  Query,
  ROW_COUNT,
  dimKey,
} from './types';
import { KIND, Kind, T } from './theme';

// Panel trường bên phải như panel "Configure" của Explore Looker (tab Tất cả trường / Đang dùng, nhóm theo bảng có số
// đếm, chân panel "Bỏ chọn tất cả · N trường · Mở Semantic Layer"); trường đang chọn tô nền theo loại như Playground
// của Cube (phân nhóm xanh, đo lường cam, thời gian xanh lá); rê chuột hiện nút lọc và nút mô tả.
const PRIMARY_ROLES = new Set([
  'key',
  'label',
  'dimension',
  'time',
  'measure',
  'row_kind',
]);

const Panel = styled.aside`
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: ${T.panel};
  border-left: 1px solid ${T.line};
  color: ${T.text};
  @media (max-width: 1000px) {
    height: 460px;
    border-left: 0;
    border-bottom: 1px solid ${T.line};
  }
  .tabs {
    display: flex;
    gap: 24px;
    padding: 0 16px;
    border-bottom: 1px solid ${T.line};
  }
  .tabs button {
    appearance: none;
    position: relative;
    border: 0;
    background: none;
    padding: 14px 0 12px;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .tabs button[aria-selected='true'] {
    color: ${T.text};
    font-weight: 600;
  }
  .tabs button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: ${T.brand};
    border-radius: 2px 2px 0 0;
  }
  .tabs button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .tabs b {
    margin-left: 6px;
    font-size: 11px;
    font-weight: 600;
    color: ${T.text3};
  }
  .head {
    display: grid;
    gap: 10px;
    padding: 12px 16px;
  }
  .viewname {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
  }
  .viewname .n {
    font-size: 11px;
    font-weight: 600;
    color: ${T.text2};
    background: ${T.hover};
    border-radius: 999px;
    padding: 1px 7px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 12px;
  }
  .group {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    border: 0;
    background: none;
    padding: 9px 8px;
    border-radius: 6px;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    color: ${T.text};
    cursor: pointer;
  }
  .group:hover {
    background: ${T.hover};
  }
  .group:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .group .car {
    font-size: 10px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  .group[aria-expanded='true'] .car {
    transform: rotate(90deg);
  }
  .group .via {
    font-size: 11.5px;
    font-weight: 400;
    color: ${T.text3};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .group .cnt {
    margin-left: auto;
    min-width: 18px;
    height: 18px;
    padding: 0 6px;
    border-radius: 9px;
    display: inline-grid;
    place-items: center;
    font-size: 11px;
    font-weight: 600;
    color: #fff;
    background: ${T.brand};
  }
  .sub {
    padding: 8px 8px 4px 30px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .more {
    appearance: none;
    border: 0;
    background: none;
    padding: 6px 8px 6px 30px;
    font: inherit;
    font-size: 12px;
    color: ${T.text2};
    cursor: pointer;
  }
  .more:hover {
    color: ${T.text};
    text-decoration: underline;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 12px;
    white-space: nowrap;
    padding: 10px 16px;
    border-top: 1px solid ${T.line};
    font-size: 12px;
    color: ${T.text2};
  }
  .foot button,
  .foot a {
    appearance: none;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: 12px;
    color: #1967d2;
    cursor: pointer;
  }
  .foot button:disabled {
    color: ${T.text3};
    cursor: default;
  }
  .foot .sp {
    flex: 1;
  }
  .empty {
    padding: 28px 16px;
    font-size: 13px;
    text-align: center;
    color: ${T.text2};
  }
`;

const Member = styled.div<{
  $kind: Kind;
  $on: boolean;
  $depth?: number;
  $off?: boolean;
}>`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  margin: 1px 0;
  border-radius: 6px;
  background: ${(p) => (p.$on ? KIND[p.$kind].bg : 'transparent')};
  transition: background 0.12s ${T.ease};
  &:hover {
    background: ${(p) => (p.$on ? KIND[p.$kind].bg : T.hover)};
  }
  .pick {
    appearance: none;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 30px;
    border: 0;
    background: none;
    padding: 0 6px 0 ${(p) => 30 + (p.$depth || 0) * 22}px;
    font: inherit;
    font-size: 13px;
    text-align: left;
    color: ${(p) => (p.$on ? KIND[p.$kind].fg : T.text)};
    font-weight: ${(p) => (p.$on ? 600 : 400)};
    cursor: pointer;
  }
  .pick:active:not(:disabled) {
    transform: scale(0.99);
  }
  .pick:disabled {
    cursor: not-allowed;
    color: ${T.text3};
  }
  .pick:disabled .g {
    color: ${T.text3};
    opacity: 0.6;
  }
  .pick:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
    border-radius: 6px;
  }
  .g {
    width: 20px;
    flex-shrink: 0;
    font-family: ${T.mono};
    font-size: 11px;
    font-weight: 600;
    text-align: center;
    color: ${(p) => KIND[p.$kind].fg};
  }
  .lb {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lock {
    font-size: 10px;
    color: ${T.text3};
  }
  .car {
    margin-left: auto;
    font-size: 9px;
    color: ${T.text3};
    transition: transform 0.15s ${T.ease};
  }
  .car.open {
    transform: rotate(90deg);
  }
  .acts {
    display: flex;
    gap: 2px;
    padding-right: 4px;
    opacity: 0;
    transition: opacity 0.12s ${T.ease};
  }
  &:hover .acts,
  &:focus-within .acts,
  .acts.keep {
    opacity: 1;
  }
  .acts button {
    appearance: none;
    width: 24px;
    height: 24px;
    display: inline-grid;
    place-items: center;
    border: 0;
    border-radius: 5px;
    background: none;
    color: ${T.text2};
    font-size: 12px;
    cursor: pointer;
  }
  .acts button:hover {
    background: rgba(32, 33, 36, 0.08);
    color: ${T.text};
  }
  .acts button.on {
    color: #1967d2;
  }
`;

const fold = (t: string) =>
  (t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

const glyph = (c: FieldColumn) =>
  c.time ? (
    <ClockCircleOutlined style={{ fontSize: 12 }} />
  ) : /int|float|decimal|double|numeric|bool/i.test(c.data_type || '') ? (
    '#'
  ) : (
    'Aa'
  );

interface Props {
  fields: Fields | null;
  loading: boolean;
  query: Query;
  onDim: (d: Dim) => void;
  onMetric: (name: string) => void;
  onSegment: (table: string, filter: string) => void;
  onFilter: (table: string, column: string) => void;
  onClear: () => void;
  semanticHref: string;
}

export default function FieldPanel(props: Props) {
  const { fields, loading, query } = props;
  const [tab, setTab] = useState<'all' | 'used'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState<Record<string, boolean>>({});
  const [times, setTimes] = useState<Record<string, boolean>>({});

  const dims = useMemo(
    () => new Set(query.dimensions.map(dimKey)),
    [query.dimensions],
  );
  const flt = useMemo(
    () => new Set(query.filters.map((f) => `${f.table}.${f.column}`)),
    [query.filters],
  );
  const segs = useMemo(
    () => new Set(query.segments.map((s) => `${s.table}.${s.filter}`)),
    [query.segments],
  );
  const used =
    query.dimensions.length +
    query.metrics.length +
    query.segments.length +
    query.filters.length;
  const total = fields
    ? fields.metrics.length +
      fields.tables.reduce((n, t) => n + t.columns.length + t.filters.length, 0)
    : 0;

  // Theo chủ đề: trường không nối được (nhiều → một) với bảng của chỉ tiêu đang chọn thì làm mờ — chọn vào sẽ đếm trùng
  // hoặc không chạy được. Như Looker làm mờ trường không join được với measure đang chọn.
  const isView = !!fields?.view;
  const reach = fields?.reach || {};
  const tableLabel = (name: string) =>
    fields?.tables.find((t) => t.name === name)?.label || name;
  const selRoots = useMemo(
    () =>
      Array.from(
        new Set(
          (fields?.metrics || [])
            .filter((m) => query.metrics.includes(m.name))
            .map((m) => m.table || ''),
        ),
      ),
    [fields, query.metrics],
  );
  const usedTables = useMemo(
    () =>
      Array.from(
        new Set(
          [...query.dimensions, ...query.filters, ...query.segments].map(
            (x) => x.table,
          ),
        ),
      ),
    [query.dimensions, query.filters, query.segments],
  );
  const dimBlock = (table: string) => {
    if (!isView) return null;
    const bad = selRoots.filter((r) => r && !(reach[table] || []).includes(r));
    return bad.length
      ? `Không dùng được với chỉ tiêu của bảng ${bad.map(tableLabel).join(', ')} — sẽ đếm trùng.`
      : null;
  };
  const metricBlock = (m: { table?: string }) => {
    if (!isView || !m.table) return null;
    const bad = usedTables.filter(
      (t) => !(reach[t] || []).includes(m.table as string),
    );
    return bad.length
      ? `Không dùng được với trường của bảng ${bad.map(tableLabel).join(', ')} đang chọn.`
      : null;
  };

  const needle = fold(q.trim());
  const match = (...xs: (string | null | undefined)[]) =>
    !needle || xs.some((x) => fold(x || '').includes(needle));
  const colUsed = (t: FieldTable, c: FieldColumn) =>
    Array.from(dims).some(
      (k) =>
        k === `${t.name}.${c.name}` || k.startsWith(`${t.name}.${c.name}:`),
    ) || flt.has(`${t.name}.${c.name}`);

  const actions = (t: FieldTable, c: FieldColumn) => {
    const on = flt.has(`${t.name}.${c.name}`);
    return (
      <span className={`acts${on ? ' keep' : ''}`}>
        <Tooltip title="Lọc theo trường này">
          <button
            type="button"
            className={on ? 'on' : undefined}
            aria-label={`Lọc theo ${c.label}`}
            onClick={() => props.onFilter(t.name, c.name)}
          >
            <FilterOutlined />
          </button>
        </Tooltip>
        <Tooltip
          placement="left"
          title={
            <div style={{ maxWidth: 300 }}>
              <b>{c.label}</b>
              <div style={{ fontFamily: T.mono, fontSize: 12, opacity: 0.8 }}>
                {t.name}.{c.name} · {c.data_type}
              </div>
              {c.description && (
                <div style={{ marginTop: 4 }}>{c.description}</div>
              )}
              {c.pii && (
                <div style={{ marginTop: 4 }}>
                  Thông tin cá nhân — giá trị bị che khi xem.
                </div>
              )}
            </div>
          }
        >
          <button type="button" aria-label={`Mô tả ${c.label}`}>
            <InfoCircleOutlined />
          </button>
        </Tooltip>
      </span>
    );
  };

  const column = (t: FieldTable, c: FieldColumn) => {
    const base = { table: t.name, column: c.name };
    const key = `${t.name}.${c.name}`;
    if (c.time) {
      const anyOn = colUsed(t, c);
      const expanded = times[key] || !!needle || (tab === 'used' && anyOn);
      return (
        <div key={key}>
          <Member $kind="time" $on={anyOn && !expanded}>
            <button
              type="button"
              className="pick"
              aria-expanded={!!expanded}
              onClick={() => setTimes((s) => ({ ...s, [key]: !expanded }))}
              title={`${c.label} · ${key}`}
            >
              <span className="g">{glyph(c)}</span>
              <span className="lb">{c.label}</span>
              {c.pii && (
                <LockOutlined className="lock" aria-label="Thông tin cá nhân" />
              )}
              <CaretRightOutlined className={`car${expanded ? ' open' : ''}`} />
            </button>
            {actions(t, c)}
          </Member>
          {expanded &&
            [
              { value: null as Grain | null, label: 'Giá trị gốc' },
              ...GRAINS,
            ].map((g) => {
              const d = { ...base, grain: g.value };
              const on = dims.has(dimKey(d));
              if (tab === 'used' && !on) return null;
              const block = on ? null : dimBlock(t.name);
              return (
                <Member key={g.label} $kind="time" $on={on} $depth={1}>
                  <button
                    type="button"
                    className="pick"
                    aria-pressed={on}
                    disabled={!!block}
                    title={block || undefined}
                    onClick={() => props.onDim(d)}
                  >
                    <span className="lb">{g.label}</span>
                  </button>
                  <span />
                </Member>
              );
            })}
        </div>
      );
    }
    const on = dims.has(dimKey(base));
    const block = on ? null : dimBlock(t.name);
    return (
      <Member key={key} $kind="dimension" $on={on} $off={!!block}>
        <button
          type="button"
          className="pick"
          aria-pressed={on}
          disabled={!!block}
          onClick={() => props.onDim(base)}
          title={block || `${c.label} · ${key}`}
        >
          <span className="g">{glyph(c)}</span>
          <span className="lb">{c.label}</span>
          {c.pii && (
            <LockOutlined className="lock" aria-label="Thông tin cá nhân" />
          )}
        </button>
        {actions(t, c)}
      </Member>
    );
  };

  const table = (t: FieldTable) => {
    const root = t.depth === 0;
    const own = (m: { table?: string }) => (isView ? m.table === t.name : root);
    const metrics = (fields?.metrics || []).filter(
      (m) =>
        own(m) &&
        match(m.label, m.name) &&
        (tab === 'all' || query.metrics.includes(m.name)),
    );
    const cols = t.columns.filter(
      (c) => match(c.label, c.name) && (tab === 'all' || colUsed(t, c)),
    );
    const primary = cols.filter(
      (c) => c.time || (c.role && PRIMARY_ROLES.has(c.role)),
    );
    const others = cols.filter((c) => !primary.includes(c));
    const showOthers =
      !!needle || tab === 'used' || more[t.name] || !primary.length;
    const segRows = t.filters.filter(
      (f) =>
        match(f.label, f.name) &&
        (tab === 'all' || segs.has(`${t.name}.${f.name}`)),
    );
    if (
      (needle || tab === 'used') &&
      !metrics.length &&
      !cols.length &&
      !segRows.length
    )
      return null;
    const count =
      query.dimensions.filter((d) => d.table === t.name).length +
      query.filters.filter((f) => f.table === t.name).length +
      query.segments.filter((s) => s.table === t.name).length +
      (fields?.metrics || []).filter(
        (m) => own(m) && query.metrics.includes(m.name),
      ).length;
    const expanded = needle || tab === 'used' ? true : open[t.name] ?? root;
    return (
      <div key={t.name}>
        <button
          type="button"
          className="group"
          aria-expanded={expanded}
          onClick={() => setOpen((s) => ({ ...s, [t.name]: !expanded }))}
          title={
            t.via
              ? `Nối qua ${t.via.parent}.${t.via.parent_column} = ${t.name}.${t.via.column}`
              : isView
                ? 'Bảng chính của chủ đề'
                : 'Bảng gốc của view'
          }
        >
          <CaretRightOutlined className="car" />
          <span style={{ minWidth: 0, display: 'grid' }}>
            <span>{t.label}</span>
            {t.via && (
              <span className="via">nối qua {t.via.parent_column}</span>
            )}
          </span>
          {count > 0 && <span className="cnt">{count}</span>}
        </button>
        {expanded && (
          <>
            {metrics.length > 0 && <div className="sub">Đo lường</div>}
            {metrics.map((m) => {
              const on = query.metrics.includes(m.name);
              const block = on ? null : metricBlock(m);
              return (
                <Member key={m.name} $kind="measure" $on={on} $off={!!block}>
                  <button
                    type="button"
                    className="pick"
                    aria-pressed={on}
                    disabled={!!block}
                    onClick={() => props.onMetric(m.name)}
                    title={block || m.description || m.label}
                  >
                    <span className="g">#</span>
                    <span className="lb">{m.label}</span>
                  </button>
                  <span className="acts">
                    <Tooltip
                      placement="left"
                      title={
                        <div style={{ maxWidth: 300 }}>
                          <b>{m.label}</b>
                          <div
                            style={{
                              fontFamily: T.mono,
                              fontSize: 12,
                              opacity: 0.8,
                            }}
                          >
                            {m.name === ROW_COUNT ? 'count()' : m.name}
                          </div>
                          {m.description && (
                            <div style={{ marginTop: 4 }}>{m.description}</div>
                          )}
                          {m.default_filters.length > 0 && (
                            <div style={{ marginTop: 4 }}>
                              Luôn lọc: {m.default_filters.join(', ')}
                            </div>
                          )}
                        </div>
                      }
                    >
                      <button type="button" aria-label={`Mô tả ${m.label}`}>
                        <InfoCircleOutlined />
                      </button>
                    </Tooltip>
                  </span>
                </Member>
              );
            })}
            {cols.length > 0 && <div className="sub">Phân nhóm</div>}
            {primary.map((c) => column(t, c))}
            {others.length > 0 &&
              (showOthers ? (
                <>
                  {others.map((c) => column(t, c))}
                  {primary.length > 0 && !needle && tab === 'all' && (
                    <button
                      type="button"
                      className="more"
                      onClick={() =>
                        setMore((s) => ({ ...s, [t.name]: false }))
                      }
                    >
                      Ẩn {others.length} cột khác
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className="more"
                  onClick={() => setMore((s) => ({ ...s, [t.name]: true }))}
                >
                  + {others.length} cột khác
                </button>
              ))}
            {segRows.length > 0 && (
              <div className="sub">Điều kiện lọc đã khai</div>
            )}
            {segRows.map((f) => {
              const on = segs.has(`${t.name}.${f.name}`);
              return (
                <Member key={f.name} $kind="filter" $on={on}>
                  <button
                    type="button"
                    className="pick"
                    aria-pressed={on}
                    onClick={() => props.onSegment(t.name, f.name)}
                    title={f.expr}
                  >
                    <span className="g">
                      <FilterOutlined style={{ fontSize: 11 }} />
                    </span>
                    <span className="lb">{f.label}</span>
                  </button>
                  <span />
                </Member>
              );
            })}
          </>
        )}
      </div>
    );
  };

  const rendered = fields?.tables.map(table).filter(Boolean) || [];

  return (
    <Panel aria-label="Trường">
      <div className="tabs" role="tablist" aria-label="Hiện trường">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'all'}
          onClick={() => setTab('all')}
        >
          Tất cả trường
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'used'}
          onClick={() => setTab('used')}
        >
          Đang dùng<b>{used}</b>
        </button>
      </div>
      <div className="head">
        {fields && (
          <div className="viewname">
            {isView ? (
              <AppstoreOutlined style={{ color: T.text3 }} />
            ) : (
              <TableOutlined style={{ color: T.text3 }} />
            )}
            {fields.label}
            {used > 0 && <span className="n">{used}</span>}
          </div>
        )}
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: T.text3 }} />}
          placeholder="Tìm trong mọi trường"
          aria-label="Tìm trường"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="list">
        {loading && !fields ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : !fields ? (
          <div className="empty">Chọn một chủ đề ở thanh trên.</div>
        ) : rendered.length ? (
          rendered
        ) : (
          <div className="empty">
            {tab === 'used'
              ? 'Chưa dùng trường nào.'
              : `Không có trường nào khớp “${q}”.`}
          </div>
        )}
      </div>
      <div className="foot">
        <button type="button" onClick={props.onClear} disabled={!used}>
          Bỏ chọn
        </button>
        <span className="sp" />
        <span>{total} trường</span>
        <a href={props.semanticHref}>
          {isView ? 'Chủ đề ↗' : 'Semantic Layer ↗'}
        </a>
      </div>
    </Panel>
  );
}
