import { useEffect, useState } from 'react';
import styled from 'styled-components';
import { Spin } from 'antd';
import ClockCircleOutlined from '@ant-design/icons/ClockCircleOutlined';
import KeyOutlined from '@ant-design/icons/KeyOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import { ColumnLite, listColumns } from '@/components/pages/semanticLayer/api';
import { KIND, T } from '@/components/pages/explore/theme';
import { Asset, Catalog, TypeIcon } from './model';

// Tab "Tổng quan" của một tài sản, theo trang chi tiết của Cube Semantic Catalog: bảng "Members" (ký hiệu + tên kỹ
// thuật · tên hiển thị · mô tả; đo lường chữ nâu cam), định nghĩa SQL của chỉ tiêu, và các mục riêng từng loại.
const Wrap = styled.div`
  display: grid;
  gap: 24px;
  padding: 4px 0 24px;
  color: ${T.text};
  a {
    color: #1a56c4;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${T.text2};
  }
  .desc {
    max-width: 860px;
    font-size: 14px;
    line-height: 1.65;
    color: ${T.text};
  }
  .desc.none {
    color: ${T.text3};
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 1px;
    max-width: 1100px;
    background: ${T.line};
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: hidden;
  }
  .facts div {
    padding: 10px 14px;
    background: #fff;
  }
  .facts dt {
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .facts dd {
    margin: 4px 0 0;
    font-size: 13.5px;
    color: ${T.text};
    overflow-wrap: anywhere;
  }
  pre {
    margin: 0;
    max-width: 1100px;
    padding: 12px 14px;
    border: 1px solid ${T.line};
    border-radius: 8px;
    background: #f8f9fa;
    font-family: ${T.mono};
    font-size: 12.5px;
    line-height: 1.7;
    color: #1967d2;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    font-size: 12.5px;
    color: ${T.text};
    background: #f1f3f4;
  }
  a.tag:hover {
    background: #e8eaed;
    color: ${T.text};
  }
`;

const Members = styled.div`
  max-width: 1100px;
  border-top: 1px solid ${T.line};
  .r {
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(160px, 1fr) minmax(0, 1.6fr);
    gap: 16px;
    align-items: center;
    min-height: 38px;
    padding: 6px 4px;
    border-bottom: 1px solid ${T.lineSoft};
    font-size: 13px;
  }
  a.r {
    color: inherit;
  }
  a.r:hover {
    background: #f8f9fa;
  }
  .n {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-family: ${T.mono};
    font-size: 12.5px;
    color: #174ea6;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .g {
    width: 18px;
    flex-shrink: 0;
    text-align: center;
    font-size: 11px;
    font-weight: 700;
    color: ${T.text2};
  }
  .r.m .n,
  .r.m .t {
    color: ${KIND.measure.fg};
  }
  .r.m .g {
    color: ${KIND.measure.fg};
  }
  .t {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: ${T.text};
  }
  .d {
    min-width: 0;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    padding: 8px 4px;
    font-size: 12.5px;
    color: ${T.text2};
  }
  .more button {
    appearance: none;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: #1967d2;
    cursor: pointer;
  }
  @media (max-width: 760px) {
    .r {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .r .d {
      display: none;
    }
  }
`;

const glyph = (dataType?: string | null, role?: string | null) => {
  if (role === 'key') return <KeyOutlined />;
  if (/date|time/i.test(dataType || '')) return <ClockCircleOutlined />;
  return /int|float|decimal|double|numeric|bool/i.test(dataType || '') ? '#' : 'Aa';
};

function Rows<R>({ items, render, limit = 30 }: { items: R[]; render: (r: R) => React.ReactNode; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      {shown.map(render)}
      {items.length > limit && (
        <div className="more">
          {all ? (
            <button type="button" onClick={() => setAll(false)}>
              Thu gọn
            </button>
          ) : (
            <>
              Còn {items.length - limit} dòng ·{' '}
              <button type="button" onClick={() => setAll(true)}>
                Hiện hết
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

interface Props {
  domain: string;
  catalog: Catalog;
  asset: Asset;
  hrefOf: (id: string) => string;
}

export default function Overview({ domain, catalog, asset: a, hrefOf }: Props) {
  const [srcCols, setSrcCols] = useState<ColumnLite[] | null>(null);
  useEffect(() => {
    setSrcCols(null);
    if (a.type === 'source') listColumns(domain, a.name).then(setSrcCols).catch(() => setSrcCols([]));
  }, [domain, a.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = Object.fromEntries(catalog.assets.map((x) => [x.id, x]));
  const cube = (t?: string) => (t ? byId[`cube:${t}`] : undefined);
  const metricsOf = (t: string) => catalog.assets.filter((x) => x.type === 'metric' && x.table === t);
  const Desc = () => <div className={`desc${a.description ? '' : ' none'}`}>{a.description || 'Chưa có mô tả.'}</div>;

  const metricRows = (list: Asset[]) => (
    <Rows
      items={list}
      render={(m) => (
        <a className="r m" key={m.id} href={hrefOf(m.id)}>
          <span className="n">
            <span className="g">#</span>
            {m.name}
          </span>
          <span className="t">{m.label}</span>
          <span className="d" title={m.description || ''}>
            {m.description || '—'}
          </span>
        </a>
      )}
    />
  );

  if (a.type === 'metric') {
    const c = cube(a.table);
    return (
      <Wrap>
        <Desc />
        <section>
          <h3>Định nghĩa SQL</h3>
          <pre>{a.expr || '—'}</pre>
        </section>
        <dl className="facts">
          <div>
            <dt>Bảng</dt>
            <dd>
              <a href={hrefOf(`cube:${a.table}`)}>{c?.label || a.table}</a>
            </dd>
          </div>
          <div>
            <dt>Phép tính</dt>
            <dd>{a.aggregation || '—'}</dd>
          </div>
          <div>
            <dt>Luôn lọc</dt>
            <dd>{a.default_filters?.length ? a.default_filters.join(', ') : 'Không — mọi dòng'}</dd>
          </div>
          <div>
            <dt>Câu hỏi đã dùng</dt>
            <dd>{a.usage ?? 0}</dd>
          </div>
        </dl>
        {!!a.synonyms?.length && (
          <section>
            <h3>Cách người dùng gọi</h3>
            <div className="chips">
              {a.synonyms.map((s) => (
                <span className="tag" key={s}>
                  {s}
                </span>
              ))}
            </div>
          </section>
        )}
        {a.answer_note && (
          <section>
            <h3>Ghi chú bắt buộc khi trả lời</h3>
            <div className="desc">{a.answer_note}</div>
          </section>
        )}
        <section>
          <h3>View của chỉ tiêu · chia nhóm được theo {c?.reach?.length || 0} bảng</h3>
          <Members>
            <a className="r" href={hrefOf(`cube:${a.table}`)}>
              <span className="n">
                <span className="g">
                  <TypeIcon type="cube" size={12} />
                </span>
                {a.table}
              </span>
              <span className="t">{c?.label}</span>
              <span className="d">bảng chính của chỉ tiêu</span>
            </a>
            {(c?.reach || []).map((r) => (
              <a className="r" key={r.table} href={hrefOf(`cube:${r.table}`)}>
                <span className="n">
                  <span className="g">
                    <TypeIcon type="cube" size={12} />
                  </span>
                  {r.table}
                </span>
                <span className="t">{cube(r.table)?.label || r.table}</span>
                <span className="d" style={{ fontFamily: T.mono, fontSize: 12 }}>
                  {r.via[0]}.{r.via[1]} = {r.table}.{r.via[2]}
                </span>
              </a>
            ))}
          </Members>
        </section>
      </Wrap>
    );
  }

  if (a.type === 'cube') {
    const cols = Array.isArray(a.columns) ? a.columns : [];
    const named = cols.filter((c) => c.label || c.role);
    return (
      <Wrap>
        <Desc />
        <section>
          <h3>Thành viên · {cols.length} cột, {metricsOf(a.name).length} chỉ tiêu</h3>
          <Members>
            {metricRows(metricsOf(a.name))}
            <Rows
              items={named.length ? named : cols}
              render={(c) => (
                <div className="r" key={c.name}>
                  <span className="n">
                    <span className="g">{glyph(c.data_type, c.role)}</span>
                    {c.name}
                    {c.pii && <LockOutlined style={{ fontSize: 10, color: T.text3 }} />}
                  </span>
                  <span className="t">{c.label || '—'}</span>
                  <span className="d" title={c.description || ''}>
                    {c.description || '—'}
                  </span>
                </div>
              )}
            />
          </Members>
        </section>
        {!!a.filters?.length && (
          <section>
            <h3>Điều kiện lọc (segments) · {a.filters.length}</h3>
            <Members>
              <Rows
                items={a.filters}
                render={(f) => (
                  <div className="r" key={f.name}>
                    <span className="n">
                      <span className="g">
                        <FilterOutlined />
                      </span>
                      {f.name}
                    </span>
                    <span className="t">{f.label}</span>
                    <span className="d" style={{ fontFamily: T.mono, fontSize: 12 }}>
                      {f.expr}
                    </span>
                  </div>
                )}
              />
            </Members>
          </section>
        )}
        <section>
          <h3>Nối được tới (nhiều → một)</h3>
          {a.reach?.length ? (
            <div className="chips">
              {a.reach.map((r) => (
                <a className="tag" key={r.table} href={hrefOf(`cube:${r.table}`)}>
                  <TypeIcon type="cube" size={12} />
                  {cube(r.table)?.label || r.table}
                </a>
              ))}
            </div>
          ) : (
            <div className="desc none">Không nối tới bảng nào.</div>
          )}
        </section>
      </Wrap>
    );
  }

  if (a.type === 'view') {
    const base = a.base_tables || [];
    return (
      <Wrap>
        <Desc />
        <dl className="facts">
          <div>
            <dt>Điều kiện mặc định</dt>
            <dd>{a.default_filters?.length ? a.default_filters.join(', ') : 'Không có'}</dd>
          </div>
          <div>
            <dt>Bỏ mặc định khi có từ</dt>
            <dd>{a.release_words?.length ? a.release_words.join(', ') : '—'}</dd>
          </div>
          <div>
            <dt>Chỉ tiêu được miễn</dt>
            <dd>{a.exempt_metrics?.length || 0}</dd>
          </div>
        </dl>
        <section>
          <h3>Bảng trong view · {base.length + (a.tables?.length || 0)}</h3>
          <Members>
            {[...base.map((t) => ({ t, main: true })), ...(a.tables || []).map((t) => ({ t, main: false }))].map(({ t, main }) => (
              <a className="r" key={t} href={hrefOf(`cube:${t}`)}>
                <span className="n">
                  <span className="g">
                    <TypeIcon type="cube" size={12} />
                  </span>
                  {t}
                </span>
                <span className="t">{cube(t)?.label || t}</span>
                <span className="d">{main ? 'bảng chính — chỉ tiêu thuộc chủ đề này' : 'bảng đi kèm'}</span>
              </a>
            ))}
          </Members>
        </section>
        <section>
          <h3>Chỉ tiêu · {base.reduce((n, t) => n + metricsOf(t).length, 0)}</h3>
          <Members>{metricRows(base.flatMap(metricsOf))}</Members>
        </section>
      </Wrap>
    );
  }

  if (a.type === 'rule')
    return (
      <Wrap>
        <Desc />
        <dl className="facts">
          <div>
            <dt>Điều kiện</dt>
            <dd style={{ fontFamily: T.mono, fontSize: 12.5 }}>{a.conditions?.join(' AND ') || '—'}</dd>
          </div>
          <div>
            <dt>Kết luận khi thoả</dt>
            <dd>{a.outcome || '—'}</dd>
          </div>
        </dl>
      </Wrap>
    );

  // bảng nguồn
  return (
    <Wrap>
      <Desc />
      <dl className="facts">
        <div>
          <dt>Số dòng</dt>
          <dd>{(a.rows || 0).toLocaleString('vi-VN')}</dd>
        </div>
        <div>
          <dt>Số cột</dt>
          <dd>{typeof a.columns === 'number' ? a.columns : '—'}</dd>
        </div>
        <div>
          <dt>Mô hình hoá</dt>
          <dd>{a.modeled ? <a href={hrefOf(`cube:${a.name}`)}>Đã khai ở Semantic Layer</a> : 'Chưa khai'}</dd>
        </div>
      </dl>
      <section>
        <h3>Cột</h3>
        {!srcCols ? (
          <Spin size="small" />
        ) : (
          <Members>
            <Rows
              items={srcCols}
              render={(c) => (
                <div className="r" key={c.column_name}>
                  <span className="n">
                    <span className="g">{glyph(c.data_type)}</span>
                    {c.column_name}
                  </span>
                  <span className="t">{c.display_name || '—'}</span>
                  <span className="d" style={{ fontFamily: T.mono, fontSize: 12 }}>
                    {c.data_type}
                  </span>
                </div>
              )}
            />
          </Members>
        )}
      </section>
    </Wrap>
  );
}
