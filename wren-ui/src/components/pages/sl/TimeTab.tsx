import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Select } from 'antd';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import ArrowRightOutlined from '@ant-design/icons/ArrowRightOutlined';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import {
  ColumnLite,
  DatasetDict,
  GRAINS,
  Grain,
  GrainDef,
  GrainProfileRow,
  grainProfile,
  isNumericType,
  listColumns,
} from '@/components/pages/semanticLayer/api';
import { KIND, T } from '@/components/pages/explore/theme';
import { Btn, Card, Code, Detail, yamlLines } from './kit';

// Tab "Thời gian": (1) mốc kỳ / năm để chatbot hiểu "kỳ này", "năm nay" — có xem trước câu nào thành điều kiện gì, cùng
// quy tắc semantic/timeframe.py; (2) cột thời gian và độ mịn như dimension group / granularities của Looker / Cube — mốc
// nào gom được thì sáng. Cột phụ: "bây giờ" lấy từ cờ kỳ hiện tại của bảng HocKy, và định nghĩa dạng YAML của Cube.
interface Term {
  code: string;
  year: number;
  label: string;
  in_data?: boolean;
}
interface CalendarInfo {
  today?: string;
  current: Term | null;
  previous?: Term | null;
  data_current?: Term | null; // dữ liệu có đến kỳ nào (kỳ đánh dấu hiện tại trong bảng lịch)
  this_year?: string[];
  last_year?: string[];
}

const ORDER: Grain[] = ['instant', 'hour', 'day', 'week', 'month', 'quarter', 'year'];
const SHORT: Record<string, string> = { instant: 'Thời điểm', hour: 'Giờ', day: 'Ngày', week: 'Tuần', month: 'Tháng', quarter: 'Quý', year: 'Năm' };
const CUBE_GRAIN: Record<string, string> = { hour: 'hour', day: 'day', week: 'week', month: 'month', quarter: 'quarter', year: 'year' };
const SEP = '::';
const keyOf = (v: unknown) => (v === null || v === undefined ? '__all__' : String(v));

const Seg = styled.div`
  display: inline-flex;
  padding: 2px;
  border: 1px solid ${T.line};
  border-radius: 999px;
  button {
    appearance: none;
    height: 30px;
    padding: 0 14px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  button b {
    margin-left: 6px;
    font-family: ${T.mono};
    font-weight: 600;
    color: ${T.text3};
  }
  button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
  }
  button:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
`;

const Preview = styled.div`
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
  .r {
    display: grid;
    grid-template-columns: 110px 18px minmax(0, 1fr);
    gap: 10px;
    align-items: start;
    padding: 10px 14px;
  }
  .r + .r {
    border-top: 1px solid ${T.lineSoft};
  }
  .q {
    font-size: 13.5px;
    font-weight: 600;
    color: ${T.text};
  }
  .a {
    padding-top: 3px;
    font-size: 11px;
    color: ${T.text3};
  }
  code {
    display: block;
    font-family: ${T.mono};
    font-size: 12.5px;
    color: #1967d2;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    margin-top: 2px;
    font-size: 12px;
    color: ${T.text2};
  }
`;

const GrainRow = styled.div`
  border: 1px solid ${T.line};
  border-radius: 8px;
  padding: 12px 14px;
  & + & {
    margin-top: 10px;
  }
  .top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 190px 32px;
    gap: 8px;
    align-items: center;
  }
  .kind {
    margin-bottom: 8px;
    font-size: 12px;
    color: ${T.text2};
  }
  .kind code {
    font-family: ${T.mono};
    color: ${T.text};
  }
  .frames {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .frames span {
    height: 24px;
    padding: 0 10px;
    display: inline-flex;
    align-items: center;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    color: ${T.text3};
    background: #f1f3f4;
  }
  .frames span.on {
    color: ${KIND.time.fg};
    background: ${KIND.time.bg};
  }
  .obs {
    margin-top: 8px;
    font-size: 12px;
    color: ${T.text2};
  }
`;

const Now = styled.div`
  padding: 14px 16px 16px;
  .lb {
    font-size: 18px;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: -0.01em;
    color: ${T.text};
  }
  .cd {
    margin-top: 2px;
    font-family: ${T.mono};
    font-size: 12.5px;
    color: ${T.text2};
  }
  dl {
    margin: 14px 0 0;
    display: grid;
    gap: 10px;
  }
  dl div {
    display: grid;
    gap: 2px;
    padding-top: 10px;
    border-top: 1px solid ${T.lineSoft};
  }
  dt {
    font-size: 12.5px;
    color: ${T.text2};
  }
  dd {
    margin: 0;
    font-family: ${T.mono};
    span {
      font-family: 'Be Vietnam Pro', system-ui, sans-serif;
    }
    font-size: 12.5px;
    color: ${T.text};
    word-spacing: 4px;
  }
  .foot {
    margin-top: 12px;
    font-size: 12.5px;
    line-height: 1.55;
    color: ${T.text2};
  }
`;

function observed(p: GrainProfileRow | undefined): string | null {
  if (!p) return null;
  let pattern = 'giờ phút lẻ';
  if (p.off_midnight === 0) pattern = 'luôn 00:00';
  else if (p.off_the_hour === 0) pattern = 'tròn giờ';
  const range = p.min_time && p.max_time ? ` · ${p.min_time} → ${p.max_time}` : '';
  return `Dữ liệu thật: ${p.row_count.toLocaleString('vi-VN')} dòng, ${pattern}${range}`;
}

interface Props {
  domain: string;
  data: DatasetDict;
  onChange: (patch: Partial<DatasetDict>) => void;
}

export default function TimeTab({ domain, data, onChange }: Props) {
  const [cal, setCal] = useState<CalendarInfo | null>(null);
  const [profile, setProfile] = useState<Record<string, GrainProfileRow>>({});
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refColumns, setRefColumns] = useState<Record<string, ColumnLite[]>>({});

  useEffect(() => {
    fetch(`/api/v1/dictionary/${domain}/calendar`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setCal)
      .catch(() => setCal(null));
  }, [domain]);

  useEffect(() => setProfile({}), [data.dataset_name]);

  const temporal = data.columns.filter((c) => c.temporal_kind);
  const textColumns = data.columns.filter((c) => !/int|float|decimal|date|time/i.test(c.data_type || ''));

  // Cột kỳ / năm: cột của bảng này hoặc của bảng nó trỏ tới (SinhVien → KhoaNganh.namBatDau).
  const refTables = useMemo(
    () => Array.from(new Set(data.columns.map((c) => c.referenced_table).filter(Boolean) as string[])).sort(),
    [data.columns],
  );
  useEffect(() => {
    refTables.forEach((t) => {
      if (refColumns[t]) return;
      listColumns(domain, t)
        .then((cols) => setRefColumns((prev) => ({ ...prev, [t]: cols })))
        .catch(() => undefined);
    });
  }, [domain, refTables]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodLike = (name: string) => /^(nam|ma_?hoc_?ky|hocky|ky)/i.test(name) || /HocKy|Nam/.test(name);
  const label = (c: { column_name: string; display_name?: string | null }) => `${c.display_name || c.column_name} · ${c.column_name}`;
  const periodOptions = [
    {
      label: `Bảng này (${data.dataset_name})`,
      options: data.columns
        .filter((c) => !c.temporal_kind)
        .sort((a, b) => Number(periodLike(b.column_name)) - Number(periodLike(a.column_name)))
        .map((c) => ({ value: `${SEP}${c.column_name}`, label: label(c) })),
    },
    ...refTables
      .filter((t) => t !== data.dataset_name && (refColumns[t] || []).length)
      .map((t) => ({
        label: `Bảng nối tới: ${t}`,
        options: (refColumns[t] || [])
          .filter((c) => !/date|time/i.test(c.data_type || ''))
          .sort((a, b) => Number(periodLike(b.column_name)) - Number(periodLike(a.column_name)))
          .map((c) => ({ value: `${t}${SEP}${c.column_name}`, label: `${label(c)} (${t})` })),
      })),
  ];
  const periodValue = data.period_column ? `${data.period_table || ''}${SEP}${data.period_column}` : undefined;
  const choosePeriod = (v?: string) => {
    if (!v) return onChange({ period_table: null, period_column: null, period_kind: null });
    const [table, column] = v.split(SEP);
    const type = table ? (refColumns[table] || []).find((c) => c.column_name === column)?.data_type : data.columns.find((c) => c.column_name === column)?.data_type;
    // Đoán sẵn: cột số (2025) là năm, cột chữ (mã "20252") là mã học kỳ — sửa lại được.
    onChange({ period_table: table || null, period_column: column, period_kind: isNumericType(type) ? 'year' : 'semester' });
  };

  const preview = useMemo(() => {
    const cur = cal?.current;
    if (!data.period_column || !data.period_kind || !cur) return [];
    const col = `${data.period_table || data.dataset_name}.${data.period_column}`;
    const prev = cal?.previous;
    const inList = (codes?: string[]) => (codes && codes.length ? `${col} IN (${codes.join(', ')})` : '—');
    if (data.period_kind === 'year')
      return [
        { q: 'năm nay', f: `${col} = ${cur.year}`, note: `năm học ${cur.year}–${cur.year + 1}` },
        { q: 'năm ngoái', f: `${col} = ${cur.year - 1}`, note: `năm học ${cur.year - 1}–${cur.year}` },
        { q: 'kỳ này', f: `${col} = ${cur.year}`, note: 'năm của kỳ hiện tại' },
        { q: 'kỳ trước', f: prev ? `${col} = ${prev.year}` : '—', note: prev ? 'năm của kỳ trước' : '' },
      ];
    return [
      { q: 'kỳ này', f: `${col} = ${cur.code}`, note: cur.label },
      { q: 'kỳ trước', f: prev ? `${col} = ${prev.code}` : '—', note: prev?.label || 'không có kỳ trước' },
      { q: 'năm nay', f: inList(cal?.this_year), note: `năm học ${cur.year}–${cur.year + 1}` },
      { q: 'năm ngoái', f: inList(cal?.last_year), note: `năm học ${cur.year - 1}–${cur.year}` },
    ];
  }, [cal, data.period_column, data.period_kind, data.period_table, data.dataset_name]);

  const detect = async () => {
    if (!data.time_column) return;
    setDetecting(true);
    setError(null);
    try {
      const rows = await grainProfile(domain, data.dataset_name, data.time_column, data.row_kind_column);
      const byKey: Record<string, GrainProfileRow> = {};
      rows.forEach((r) => (byKey[keyOf(r.row_kind_value)] = r));
      setProfile(byKey);
      // Gợi ý chỉ đổ vào form: giữ nhãn / độ mịn đã sửa, thêm loại dòng mới phát hiện.
      const existing: Record<string, GrainDef> = {};
      data.grains.forEach((g) => (existing[keyOf(g.row_kind_value)] = g));
      const merged: GrainDef[] = rows.map(
        (r) =>
          existing[keyOf(r.row_kind_value)] || {
            row_kind_value: r.row_kind_value === null ? null : String(r.row_kind_value),
            label: r.row_kind_value === null ? data.display_name || data.dataset_name : String(r.row_kind_value),
            grain: r.suggested_grain || 'instant',
          },
      );
      data.grains.forEach((g) => {
        if (!merged.some((m) => keyOf(m.row_kind_value) === keyOf(g.row_kind_value))) merged.push(g);
      });
      onChange({ grains: merged });
    } catch (e) {
      setError(e.message);
    } finally {
      setDetecting(false);
    }
  };

  const updateGrain = (i: number, patch: Partial<GrainDef>) => onChange({ grains: data.grains.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  const timeCol = data.columns.find((c) => c.column_name === data.time_column);
  const yearSample = cal?.current ? String(cal.current.year) : '2025';
  const codeSample = cal?.current?.code || '20252';

  return (
    <Detail>
      <Card aria-label="Thời gian">
        <div className="sec">
          <h4>Mốc kỳ / năm</h4>
          <p style={{ margin: '-6px 0 14px', fontSize: 13, color: T.text2 }}>
            Để chatbot hiểu “năm nay”, “kỳ này”, “kỳ trước”, “năm ngoái” trong câu hỏi về bảng này.
          </p>
          <div className="two">
            <label className="f">
              <span>Cột kỳ / năm</span>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="không dùng mốc kỳ / năm"
                value={periodValue}
                options={periodOptions}
                onChange={choosePeriod}
              />
              <small>Chọn được cột của bảng nối tới. Bảng danh mục hoặc số liệu cộng dồn thì để trống.</small>
            </label>
            <div className="f">
              <span>Loại giá trị</span>
              <div>
                <Seg role="group" aria-label="Loại giá trị kỳ / năm">
                  <button type="button" aria-pressed={data.period_kind === 'year'} disabled={!data.period_column} onClick={() => onChange({ period_kind: 'year' })}>
                    Năm<b>{yearSample}</b>
                  </button>
                  <button
                    type="button"
                    aria-pressed={data.period_kind === 'semester'}
                    disabled={!data.period_column}
                    onClick={() => onChange({ period_kind: 'semester' })}
                  >
                    Mã học kỳ<b>{codeSample}</b>
                  </button>
                </Seg>
              </div>
            </div>
          </div>
          <div className="f">
            <span>Xem trước: câu hỏi được hiểu thành</span>
            {preview.length ? (
              <Preview>
                {preview.map((p) => (
                  <div className="r" key={p.q}>
                    <span className="q">“{p.q}”</span>
                    <ArrowRightOutlined className="a" />
                    <span>
                      <code title={p.f}>{p.f}</code>
                      {p.note && <small>{p.note}</small>}
                    </span>
                  </div>
                ))}
              </Preview>
            ) : (
              <small>
                {data.period_column ? 'Không đọc được lịch học kỳ để xem trước.' : 'Chọn cột kỳ / năm để xem câu hỏi sẽ được hiểu thành điều kiện gì.'}
              </small>
            )}
          </div>
        </div>
        <div className="sec">
          <h4>Cột thời gian chính</h4>
          <p style={{ margin: '-6px 0 14px', fontSize: 13, color: T.text2 }}>
            Câu hỏi có mốc ngày (“tháng này”, “từ 01/09 đến nay”) mà không nói rõ cột ngày nào thì chatbot tính theo cột
            này — như cột thời gian mặc định của chỉ tiêu trong dbt. Bảng chỉ ghi theo kỳ / năm thì để trống.
          </p>
          <label className="f" style={{ maxWidth: 520 }}>
            <span>Cột thời gian chính</span>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder={temporal.length ? 'chọn cột ngày / ngày giờ' : 'bảng không có cột ngày / ngày giờ'}
              value={data.time_column || undefined}
              options={temporal.map((c) => ({ value: c.column_name, label: `${label(c)} (${c.temporal_kind === 'date' ? 'ngày' : 'ngày giờ'})` }))}
              onChange={(v) => onChange({ time_column: v || null })}
            />
          </label>
          <details style={{ marginTop: 16 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 500, color: T.text2 }}>
              Nâng cao: độ mịn và loại dòng (chatbot chưa dùng)
            </summary>
            <div style={{ marginTop: 12 }}>
          <div className="two">
            <div className="f">
              <span>Phát hiện độ mịn từ dữ liệu</span>
              <div>
                <Btn type="button" disabled={!data.time_column || detecting} onClick={detect} title="Đọc dữ liệu thật để gợi ý độ mịn">
                  <ReloadOutlined spin={detecting} /> Phát hiện
                </Btn>
              </div>
              <small>Cần chọn cột thời gian chính trước.</small>
            </div>
            <label className="f">
              <span>Cột phân loại dòng</span>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="không có (cả bảng một độ mịn)"
                value={data.row_kind_column || undefined}
                options={textColumns.map((c) => ({ value: c.column_name, label: label(c) }))}
                onChange={(v) => onChange({ row_kind_column: v || null, grains: [] })}
              />
              <small>Chỉ cần khi một bảng trộn nhiều loại dòng có độ mịn khác nhau.</small>
            </label>
          </div>
          {error && (
            <div style={{ display: 'flex', gap: 8, padding: '10px 12px', borderRadius: 8, background: '#fce8e6', color: '#a50e0e', fontSize: 13, marginBottom: 12 }}>
              <WarningOutlined style={{ marginTop: 3 }} />
              {error}
            </div>
          )}
          <div className="f">
            <span>Độ mịn</span>
            {data.grains.length === 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <small>{data.time_column ? 'Chưa khai. Bấm “Phát hiện” để lấy gợi ý từ dữ liệu.' : 'Chưa khai.'}</small>
                {!data.row_kind_column && (
                  <Btn type="button" onClick={() => onChange({ grains: [{ row_kind_value: null, label: data.display_name || data.dataset_name, grain: 'day' }] })}>
                    <PlusOutlined /> Khai một độ mịn cho cả bảng
                  </Btn>
                )}
              </div>
            ) : (
              <div>
                {data.grains.map((g, i) => {
                  const at = ORDER.indexOf(g.grain);
                  const obs = observed(profile[keyOf(g.row_kind_value)]);
                  return (
                    <GrainRow key={keyOf(g.row_kind_value)}>
                      <div className="kind">
                        {g.row_kind_value === null ? (
                          'Cả bảng'
                        ) : (
                          <>
                            Loại dòng <code>{g.row_kind_value}</code>
                          </>
                        )}
                      </div>
                      <div className="top">
                        <Input aria-label="Nhãn" value={g.label || ''} onChange={(e) => updateGrain(i, { label: e.target.value })} />
                        <Select aria-label="Độ mịn gốc" value={g.grain} options={GRAINS} onChange={(grain: Grain) => updateGrain(i, { grain })} />
                        <Btn
                          type="button"
                          $kind="danger"
                          className="sq"
                          aria-label="Xoá độ mịn"
                          onClick={() => onChange({ grains: data.grains.filter((_, j) => j !== i) })}
                        >
                          <DeleteOutlined />
                        </Btn>
                      </div>
                      <div className="frames" aria-label="Gom được theo">
                        {ORDER.map((o, j) => (
                          <span key={o} className={j >= at ? 'on' : ''}>
                            {SHORT[o]}
                          </span>
                        ))}
                      </div>
                      {obs && <div className="obs">{obs}</div>}
                    </GrainRow>
                  );
                })}
              </div>
            )}
          </div>
            </div>
          </details>
        </div>
      </Card>

      <div className="side">
        <Card aria-label="Bây giờ">
          <header>
            <div className="t">
              <h3>Bây giờ{cal?.today ? ` · ${cal.today}` : ''}</h3>
            </div>
          </header>
          {cal?.current ? (
            <Now>
              <div className="lb">{cal.current.label}</div>
              <div className="cd">{cal.current.code}</div>
              <dl>
                <div>
                  <dt>Kỳ trước</dt>
                  <dd>
                    {cal.previous ? (
                      <>
                        {cal.previous.code}
                        <span style={{ fontFamily: 'inherit', color: T.text2, wordSpacing: 0 }}> · {cal.previous.label}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Năm học này</dt>
                  <dd>{(cal.this_year || []).join('  ') || '—'}</dd>
                </div>
                <div>
                  <dt>Năm học trước</dt>
                  <dd>{(cal.last_year || []).join('  ') || '—'}</dd>
                </div>
                {cal.data_current && cal.data_current.code !== cal.current.code && (
                  <div>
                    <dt>Dữ liệu có đến</dt>
                    <dd>
                      {cal.data_current.code}
                      <span style={{ fontFamily: 'inherit', color: T.text2, wordSpacing: 0 }}> · {cal.data_current.label}</span>
                    </dd>
                  </div>
                )}
              </dl>
              <div className="foot">
                Tính theo ngày hôm nay, năm học bắt đầu từ tháng 9 — như Looker / Cube.
                {cal.current.in_data === false &&
                  ' Bảng lịch chưa có kỳ này nên câu hỏi về mốc này sẽ được trả lời là chưa có số liệu.'}
              </div>
            </Now>
          ) : (
            <Now>
              <div className="foot">Không đọc được lịch học kỳ.</div>
            </Now>
          )}
        </Card>
        <Card aria-label="Định nghĩa">
          <header>
            <div className="t">
              <h3>Định nghĩa</h3>
            </div>
            <span style={{ fontSize: 12, color: T.text3 }}>dạng YAML của Cube</span>
          </header>
          <Code>
            <span className="m">dimensions:</span>
            {'\n'}
            {data.time_column ? (
              yamlLines([
                [0, '- name', data.time_column],
                ...(timeCol?.display_name ? ([[1, 'title', `"${timeCol.display_name}"`]] as [number, string, string][]) : []),
                [1, 'type', 'time'],
                ...(data.grains.length
                  ? ([
                      [
                        1,
                        'granularities',
                        `[${ORDER.slice(Math.min(...data.grains.map((g) => ORDER.indexOf(g.grain))))
                          .filter((o) => CUBE_GRAIN[o])
                          .map((o) => CUBE_GRAIN[o])
                          .join(', ')}]`,
                      ],
                    ] as [number, string, string][])
                  : []),
              ])
            ) : (
              <span className="m"># chưa chọn cột thời gian chính</span>
            )}
            {data.period_column && (
              <>
                {yamlLines([
                  [0, '- name', `${data.period_column}`],
                  [1, 'sql', data.period_table ? `{${data.period_table}}.${data.period_column}` : `{CUBE}.${data.period_column}`],
                  [1, 'meta', `{ ${data.period_kind === 'year' ? 'năm' : 'mã học kỳ'} }`],
                ])}
              </>
            )}
          </Code>
        </Card>
      </div>
    </Detail>
  );
}
