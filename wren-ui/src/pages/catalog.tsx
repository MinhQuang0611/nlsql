import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import styled from 'styled-components';
import { Input, Select, Spin } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import ReadOutlined from '@ant-design/icons/ReadOutlined';
import RightOutlined from '@ant-design/icons/RightOutlined';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import { T } from '@/components/pages/explore/theme';
import Overview from '@/components/pages/catalog/Overview';
import { Asset, AssetType, Catalog, TYPES, TypeIcon, TypeLine, ago, lineage } from '@/components/pages/catalog/model';

// Danh mục dữ liệu — theo Semantic Catalog của Cube: (1) danh sách tài sản (lọc theo loại bên trái, thẻ ở giữa, xem
// nhanh bên phải với tab Tổng quan / Dòng dõi); (2) trang một tài sản (đường dẫn, tiêu đề, chip loại / cập nhật / câu
// hỏi đã dùng, tab Tổng quan / Dòng dõi). Dữ liệu: /api/v1/dictionary/{domain}/catalog.
const LineageGraph = dynamic(() => import('@/components/pages/catalog/LineageGraph'), { ssr: false });
const DOMAINS = ['qldt', 'tcns'];
const LINK = '#1a56c4'; // tên tài sản dạng link, như chữ tím của Cube nhưng theo hệ màu của app
const MAX_ROWS = 120;

const App = styled.div`
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  height: calc(100vh - 48px);
  background: ${T.canvas};
  color: ${T.text};
  -webkit-font-smoothing: antialiased;
  @media (max-width: 1000px) {
    height: auto;
  }
`;

const Top = styled.header`
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  background: ${T.panel};
  border-bottom: 1px solid ${T.line};
  .name {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .name .anticon {
    color: ${T.text2};
  }
  .slash {
    color: ${T.text3};
  }
`;

const ListView = styled.div<{ $preview: boolean }>`
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr) ${(p) => (p.$preview ? '400px' : '0')};
  min-height: 0;
  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
  }
  .facets {
    padding: 14px 10px;
    border-right: 1px solid ${T.line};
    background: ${T.panel};
    overflow-y: auto;
  }
  .facets h4 {
    margin: 14px 8px 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .facets button {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    border: 0;
    background: none;
    padding: 7px 10px;
    border-radius: 6px;
    font: inherit;
    font-size: 13.5px;
    color: ${T.text};
    cursor: pointer;
  }
  .facets button:hover {
    background: ${T.hover};
  }
  .facets button[aria-pressed='true'] {
    background: #eef1f6;
    font-weight: 600;
  }
  .facets button b {
    min-width: 22px;
    padding: 0 6px;
    border-radius: 999px;
    background: #f1f3f4;
    font-size: 11.5px;
    font-weight: 600;
    color: ${T.text2};
    text-align: center;
  }
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 12px 16px;
    border-bottom: 1px solid ${T.line};
    background: ${T.panel};
    font-size: 13px;
    color: ${T.text2};
  }
  .tools label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .cards {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 16px 24px;
    display: grid;
    align-content: start;
    gap: 8px;
  }
  .card {
    appearance: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px 16px;
    align-items: center;
    width: 100%;
    padding: 12px 16px;
    border: 1px solid ${T.line};
    border-radius: 8px;
    background: #fff;
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: border-color 0.12s ${T.ease}, box-shadow 0.12s ${T.ease};
  }
  .card:hover {
    border-color: #c4c7c5;
    box-shadow: 0 1px 4px rgba(32, 33, 36, 0.08);
  }
  .card[aria-current='true'] {
    border-color: ${LINK};
    box-shadow: 0 0 0 1px ${LINK};
  }
  .card:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .card .nm {
    font-size: 14.5px;
    font-weight: 600;
    color: ${LINK};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .card .sub {
    grid-column: 1;
  }
  .card .when {
    grid-row: 1 / span 2;
    grid-column: 2;
    font-size: 12.5px;
    color: ${T.text2};
    white-space: nowrap;
    text-align: right;
  }
  .card .q {
    display: inline-block;
    margin-top: 4px;
    font-size: 11px;
    font-weight: 700;
    color: #137333;
    background: #e6f4ea;
    border-radius: 4px;
    padding: 0 6px;
  }
  .more {
    padding: 8px 4px;
    font-size: 12.5px;
    color: ${T.text2};
  }
  .preview {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid ${T.line};
    background: ${T.panel};
    overflow: hidden;
  }
  .preview .ph {
    padding: 16px 18px 0;
  }
  .preview h2 {
    margin: 6px 0 2px;
    font-size: 18px;
    font-weight: 600;
    color: ${LINK};
    letter-spacing: -0.01em;
  }
  .preview .d {
    font-size: 13px;
    line-height: 1.55;
    color: ${T.text2};
  }
  .preview .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 18px 18px;
  }
  .preview .graph {
    flex: 1;
    min-height: 320px;
    margin: 0 0 12px;
    border-top: 1px solid ${T.line};
  }
  .preview .open {
    margin: 12px 18px 16px;
  }
  dl.kv {
    margin: 12px 0 0;
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 8px 16px;
    font-size: 13px;
  }
  dl.kv dt {
    color: ${T.text2};
  }
  dl.kv dd {
    margin: 0;
    text-align: right;
    color: ${T.text};
  }
  .plist {
    margin-top: 14px;
    border-top: 1px solid ${T.line};
  }
  .plist div {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 2px;
    border-bottom: 1px solid ${T.lineSoft};
    font-size: 13px;
  }
`;

const Tabs = styled.div`
  display: flex;
  gap: 22px;
  border-bottom: 1px solid ${T.line};
  button {
    appearance: none;
    position: relative;
    border: 0;
    background: none;
    padding: 10px 0;
    font: inherit;
    font-size: 13.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  button[aria-selected='true'] {
    color: ${T.text};
    font-weight: 600;
  }
  button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: ${LINK};
  }
  button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

const Detail = styled.div`
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: ${T.panel};
  .head {
    padding: 16px 24px 0;
  }
  .crumb {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: ${T.text2};
  }
  .crumb a {
    color: ${LINK};
  }
  .crumb .anticon {
    font-size: 9px;
    color: ${T.text3};
  }
  h1 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 8px 0 10px;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: ${T.text};
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 8px;
    border-radius: 4px;
    background: #f1f3f4;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${T.text2};
  }
  .chip b {
    font-weight: 700;
    letter-spacing: 0;
    text-transform: none;
    color: ${T.text};
  }
  .chip .n {
    color: #fff;
    background: #1e8e3e;
    border-radius: 3px;
    padding: 0 5px;
    letter-spacing: 0;
  }
  .acts {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
  .acts a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 12px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    font-size: 13px;
    color: ${T.text};
  }
  .acts a:hover {
    background: ${T.hover};
  }
  .tabs {
    margin-top: 14px;
  }
  .content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 18px 24px;
  }
  .content.graph {
    padding: 0;
    overflow: hidden;
  }
`;

const FACETS: { group: string; types: AssetType[] }[] = [
  { group: 'Mô hình', types: ['view', 'cube', 'metric'] },
  { group: 'Nguồn', types: ['source'] },
  { group: 'Nơi dùng', types: ['rule'] },
];

const fold = (t: string) =>
  (t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');

export default function CatalogPage() {
  const router = useRouter();
  const [domain, setDomain] = useState('qldt');
  const [cat, setCat] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [facet, setFacet] = useState<'all' | AssetType>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'type' | 'name' | 'updated'>('type');
  const [sel, setSel] = useState<string | null>(null);
  const [ptab, setPtab] = useState<'overview' | 'lineage'>('overview');

  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  useEffect(() => {
    if (router.isReady && typeof router.query.domain === 'string' && DOMAINS.includes(router.query.domain)) setDomain(router.query.domain);
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setCat(null);
    setError(null);
    fetch(`/api/v1/dictionary/${domain}/catalog`)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.detail || `Lỗi ${r.status}`);
        setCat(body);
      })
      .catch((e) => setError(e.message));
  }, [domain]);

  const assetId = typeof router.query.asset === 'string' ? router.query.asset : null;
  const tab = router.query.tab === 'lineage' ? 'lineage' : 'overview';
  const hrefOf = (id: string, t?: string) => `/catalog?domain=${domain}&asset=${encodeURIComponent(id)}${t ? `&tab=${t}` : ''}`;
  const open = (id: string, t?: string) => router.push(hrefOf(id, t), undefined, { shallow: true });
  const setTab = (t: string) => router.replace(hrefOf(assetId as string, t), undefined, { shallow: true });

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: cat?.assets.length || 0 };
    cat?.assets.forEach((a) => (c[a.type] = (c[a.type] || 0) + 1));
    return c;
  }, [cat]);

  const list = useMemo(() => {
    if (!cat) return [];
    const needle = fold(q.trim());
    const out = cat.assets.filter(
      (a) => (facet === 'all' || a.type === facet) && (!needle || fold(`${a.label} ${a.name} ${a.description || ''}`).includes(needle)),
    );
    return out.sort((a, b) =>
      sort === 'name'
        ? a.label.localeCompare(b.label)
        : sort === 'updated'
        ? (b.updated_at || '').localeCompare(a.updated_at || '')
        : TYPES[b.type].order - TYPES[a.type].order || a.label.localeCompare(b.label),
    );
  }, [cat, facet, q, sort]);

  const byId = useMemo(() => Object.fromEntries((cat?.assets || []).map((a) => [a.id, a])), [cat]);
  const asset: Asset | undefined = assetId ? byId[assetId] : undefined;
  const preview: Asset | undefined = sel ? byId[sel] : undefined;

  const topBar = (
    <Top>
      <span className="name">
        <ReadOutlined /> Danh mục dữ liệu
      </span>
      <span className="slash">/</span>
      <Select
        size="small"
        aria-label="Nguồn dữ liệu"
        value={domain}
        style={{ width: 96 }}
        options={DOMAINS.map((d) => ({ value: d, label: d }))}
        onChange={(d) => {
          setDomain(d);
          router.replace(`/catalog?domain=${d}`, undefined, { shallow: true });
        }}
      />
    </Top>
  );

  if (!cat)
    return (
      <SimpleLayout>
        <App className="kb-admin">
          {topBar}
          <div style={{ display: 'grid', placeItems: 'center', color: error ? '#a50e0e' : undefined }}>{error || <Spin />}</div>
        </App>
      </SimpleLayout>
    );

  // ── trang một tài sản ──
  if (assetId) {
    if (!asset)
      return (
        <SimpleLayout>
          <App className="kb-admin">
            {topBar}
            <div style={{ display: 'grid', placeItems: 'center', color: T.text2 }}>
              Không tìm thấy tài sản này. <a href={`/catalog?domain=${domain}`}>Về danh mục</a>
            </div>
          </App>
        </SimpleLayout>
      );
    const lin = lineage(cat, asset.id);
    const semanticHref =
      asset.type === 'cube' || asset.type === 'metric'
        ? `/semantic-layer?domain=${domain}&table=${asset.type === 'cube' ? asset.name : asset.table}`
        : asset.type === 'view' || asset.type === 'rule'
        ? `/business-rules?domain=${domain}&tab=${asset.type === 'view' ? 'subjects' : 'expert'}`
        : asset.modeled
        ? `/semantic-layer?domain=${domain}&table=${asset.name}`
        : null;
    const exploreRoot = asset.type === 'cube' ? asset.name : asset.type === 'metric' ? asset.table : null;
    return (
      <SimpleLayout>
        <App className="kb-admin">
          {topBar}
          <Detail>
            <div className="head">
              <div className="crumb">
                <a href={`/catalog?domain=${domain}`}>Danh mục</a>
                <RightOutlined />
                <a
                  href={`/catalog?domain=${domain}`}
                  onClick={(e) => {
                    e.preventDefault();
                    setFacet(asset.type);
                    router.push(`/catalog?domain=${domain}`, undefined, { shallow: true });
                  }}
                >
                  {TYPES[asset.type].plural}
                </a>
                <RightOutlined />
                <span>{asset.label}</span>
              </div>
              <h1>
                <TypeIcon type={asset.type} size={20} />
                {asset.label}
                <span className="acts">
                  {exploreRoot && (
                    <a href={`/explore?domain=${domain}&root=${exploreRoot}${asset.type === 'metric' ? `&m=${asset.name}` : ''}`}>
                      <CompassOutlined /> Khám phá
                    </a>
                  )}
                  {semanticHref && (
                    <a href={semanticHref}>
                      <EditOutlined /> Sửa định nghĩa
                    </a>
                  )}
                </span>
              </h1>
              <div className="chips">
                <span className="chip">
                  Loại <b>{TYPES[asset.type].label}</b>
                </span>
                <span className="chip">
                  Tên mã <b style={{ fontFamily: T.mono }}>{asset.name}</b>
                </span>
                {asset.updated_at && (
                  <span className="chip">
                    Cập nhật <b>{ago(asset.updated_at).replace('Cập nhật ', '')}</b>
                  </span>
                )}
                {asset.type === 'metric' && (
                  <span className="chip" title="Số câu trả lời trong log chat dùng đúng chỉ tiêu này (nhánh dịch bằng code)">
                    Câu hỏi đã dùng <span className="n">{asset.usage ?? 0}</span>
                  </span>
                )}
                <span className="chip">
                  Dòng dõi <b>{lin.up} trước · {lin.down} sau</b>
                </span>
              </div>
              <Tabs className="tabs" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>
                  Tổng quan
                </button>
                <button type="button" role="tab" aria-selected={tab === 'lineage'} onClick={() => setTab('lineage')}>
                  Dòng dõi
                </button>
              </Tabs>
            </div>
            <div className={`content${tab === 'lineage' ? ' graph' : ''}`}>
              {tab === 'lineage' ? (
                <LineageGraph catalog={cat} id={asset.id} onOpen={(id) => open(id, 'lineage')} />
              ) : (
                <Overview domain={domain} catalog={cat} asset={asset} hrefOf={(id) => hrefOf(id)} />
              )}
            </div>
          </Detail>
        </App>
      </SimpleLayout>
    );
  }

  // ── danh sách tài sản ──
  return (
    <SimpleLayout>
      <App className="kb-admin">
        {topBar}
        <ListView $preview={!!preview}>
          <nav className="facets" aria-label="Loại tài sản">
            <button type="button" aria-pressed={facet === 'all'} onClick={() => setFacet('all')}>
              Tất cả <b>{counts.all}</b>
            </button>
            {FACETS.map((f) => (
              <div key={f.group}>
                <h4>{f.group}</h4>
                {f.types.map((t) => (
                  <button key={t} type="button" aria-pressed={facet === t} onClick={() => setFacet(t)}>
                    {TYPES[t].plural} <b>{counts[t] || 0}</b>
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="main">
            <div className="tools">
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: T.text3 }} />}
                placeholder="Gõ tên tài sản để tìm…"
                aria-label="Tìm tài sản"
                style={{ flex: '1 1 260px', maxWidth: 460 }}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <label>
                Sắp xếp
                <Select
                  size="small"
                  aria-label="Sắp xếp"
                  value={sort}
                  style={{ width: 150 }}
                  options={[
                    { value: 'type', label: 'Theo loại' },
                    { value: 'name', label: 'Theo tên' },
                    { value: 'updated', label: 'Mới cập nhật' },
                  ]}
                  onChange={setSort}
                />
              </label>
              <span>{list.length.toLocaleString('vi-VN')} tài sản</span>
            </div>
            <div className="cards" role="list">
              {list.slice(0, MAX_ROWS).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="listitem"
                  className="card"
                  aria-current={a.id === sel}
                  onClick={() => {
                    setSel(a.id);
                    setPtab('overview');
                  }}
                  onDoubleClick={() => open(a.id)}
                >
                  <span className="nm">{a.label}</span>
                  <span className="when">
                    {a.type === 'source' ? `${(a.rows || 0).toLocaleString('vi-VN')} dòng` : ago(a.updated_at)}
                    {a.type === 'metric' && (
                      <>
                        <br />
                        <span className="q">{a.usage ?? 0} câu hỏi</span>
                      </>
                    )}
                  </span>
                  <span className="sub">
                    <TypeLine type={a.type} />
                  </span>
                </button>
              ))}
              {list.length > MAX_ROWS && <div className="more">Còn {list.length - MAX_ROWS} tài sản — gõ tên hoặc chọn loại để thu hẹp.</div>}
              {!list.length && <div className="more">Không có tài sản nào khớp.</div>}
            </div>
          </div>
          {preview && (
            <aside className="preview" aria-label="Xem nhanh">
              <div className="ph">
                <TypeLine type={preview.type} />
                <h2>{preview.label}</h2>
                <div className="d">{preview.description || 'Chưa có mô tả.'}</div>
                <Tabs role="tablist" style={{ marginTop: 12 }}>
                  <button type="button" role="tab" aria-selected={ptab === 'overview'} onClick={() => setPtab('overview')}>
                    Tổng quan
                  </button>
                  <button type="button" role="tab" aria-selected={ptab === 'lineage'} onClick={() => setPtab('lineage')}>
                    Dòng dõi
                  </button>
                </Tabs>
              </div>
              {ptab === 'lineage' ? (
                <div className="graph">
                  <LineageGraph catalog={cat} id={preview.id} onOpen={(id) => setSel(id)} compact />
                </div>
              ) : (
                <div className="body">
                  <dl className="kv">
                    <dt>Tên mã</dt>
                    <dd style={{ fontFamily: T.mono, fontSize: 12.5 }}>{preview.name}</dd>
                    {preview.updated_at && (
                      <>
                        <dt>Cập nhật</dt>
                        <dd>{new Date(preview.updated_at + 'Z').toLocaleString('vi-VN')}</dd>
                      </>
                    )}
                    {preview.updated_by && (
                      <>
                        <dt>Người sửa</dt>
                        <dd>{preview.updated_by}</dd>
                      </>
                    )}
                    {preview.type === 'source' && (
                      <>
                        <dt>Số dòng</dt>
                        <dd>{(preview.rows || 0).toLocaleString('vi-VN')}</dd>
                        <dt>Đã mô hình hoá</dt>
                        <dd>{preview.modeled ? 'Có' : 'Chưa'}</dd>
                      </>
                    )}
                    {preview.type === 'metric' && (
                      <>
                        <dt>Bảng</dt>
                        <dd>{byId[`cube:${preview.table}`]?.label || preview.table}</dd>
                        <dt>Công thức</dt>
                        <dd style={{ fontFamily: T.mono, fontSize: 12 }}>{preview.expr}</dd>
                        <dt>Câu hỏi đã dùng</dt>
                        <dd>{preview.usage ?? 0}</dd>
                      </>
                    )}
                  </dl>
                  {preview.type === 'cube' && Array.isArray(preview.columns) && (
                    <div className="plist">
                      {preview.columns
                        .filter((c) => c.label || c.role)
                        .slice(0, 12)
                        .map((c) => (
                          <div key={c.name}>
                            <span style={{ fontFamily: T.mono, fontSize: 12, color: T.text2 }}>{c.name}</span>
                            <span style={{ marginLeft: 'auto', color: T.text }}>{c.label}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
              <div className="open">
                <a href={hrefOf(preview.id, ptab === 'lineage' ? 'lineage' : undefined)} style={{ color: LINK, fontWeight: 600, fontSize: 13.5 }}>
                  Mở trang chi tiết <RightOutlined style={{ fontSize: 10 }} />
                </a>
              </div>
            </aside>
          )}
        </ListView>
      </App>
    </SimpleLayout>
  );
}
