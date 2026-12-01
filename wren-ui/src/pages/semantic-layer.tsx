import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import styled from 'styled-components';
import { Input, Modal, Select, Spin, message } from 'antd';
import ApartmentOutlined from '@ant-design/icons/ApartmentOutlined';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import DeploymentUnitOutlined from '@ant-design/icons/DeploymentUnitOutlined';
import UserOutlined from '@ant-design/icons/UserOutlined';
import SafetyCertificateOutlined from '@ant-design/icons/SafetyCertificateOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import TableTree from '@/components/pages/sl/TableTree';
import DataTab from '@/components/pages/sl/DataTab';
import ColumnsTab from '@/components/pages/sl/ColumnsTab';
import ColumnEditor from '@/components/pages/sl/ColumnEditor';
import MetricsTab from '@/components/pages/sl/MetricsTab';
import FiltersTab from '@/components/pages/sl/FiltersTab';
import { T } from '@/components/pages/explore/theme';
import GeneralTab from '@/components/pages/sl/GeneralTab';
import TimeTab from '@/components/pages/sl/TimeTab';
import RelationshipsTab from '@/components/pages/sl/RelationshipsTab';
import ValidatorPanel, { Issue, Validation } from '@/components/pages/sl/ValidatorPanel';
import {
  ColumnDict,
  ColumnLite,
  DatasetDict,
  FilterDef,
  MetricDef,
  TableListItem,
  getTable,
  listColumns,
  listTables,
  saveTable,
} from '@/components/pages/semanticLayer/api';

// Semantic Layer — bố cục theo Data Model của Cube: thanh trên (tên trang, nguồn, Thử trong Khám phá, Xem sơ đồ, Lưu),
// cây bảng bên trái, bên phải là bảng đang mở với các tab. Tab "Dữ liệu" để xem dữ liệu thật của bảng.
// Sơ đồ dùng reactflow (chỉ chạy ở trình duyệt) — nạp động.
const GraphTab = dynamic(() => import('@/components/pages/sl/GraphTab'), { ssr: false });

const DOMAINS = ['qldt', 'tcns'];
const NAME_KEY = 'semantic-layer-editor-name';

const GENERAL_FIELDS: (keyof DatasetDict)[] = ['display_name', 'description', 'grain', 'synonyms', 'business_group', 'layer', 'dataset_type', 'create_column'];
const TIME_FIELDS: (keyof DatasetDict)[] = ['time_column', 'row_kind_column', 'period_table', 'period_column', 'period_kind', 'grains'];
const pick = (d: DatasetDict | null, fields: (keyof DatasetDict)[]) => (d ? JSON.stringify(fields.map((f) => d[f] ?? null)) : '');

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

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
  flex-wrap: wrap;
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
  .sp {
    flex: 1;
  }
  .unsaved {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: #b06000;
  }
  .unsaved::before {
    content: '';
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #f29900;
  }
  .ghost {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 14px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text};
    cursor: pointer;
    text-decoration: none;
    transition: background 0.12s ${T.ease};
  }
  .ghost:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .ghost:active {
    transform: scale(0.97);
  }
  .ghost.on {
    border-color: #aecbfa;
    background: #e8f0fe;
    color: #174ea6;
  }
  .badge {
    min-width: 18px;
    height: 18px;
    padding: 0 6px;
    border-radius: 9px;
    display: inline-grid;
    place-items: center;
    font-size: 11px;
    font-weight: 700;
    color: #fff;
  }
  .badge.err {
    background: #d93025;
  }
  .badge.warn {
    background: #f29900;
  }
  .save {
    appearance: none;
    height: 34px;
    padding: 0 18px;
    border: 0;
    border-radius: 999px;
    background: ${T.brand};
    color: #fff;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.12s ${T.ease}, transform 0.12s ${T.ease};
  }
  .save:hover:not(:disabled) {
    background: ${T.brandHover};
  }
  .save:active:not(:disabled) {
    transform: scale(0.97);
  }
  .save:disabled {
    background: #e8eaed;
    color: ${T.text3};
    cursor: not-allowed;
  }
  .ghost:focus-visible,
  .save:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

const Body = styled.div`
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  min-height: 0;
  @media (max-width: 1000px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const Main = styled.main`
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  .head {
    padding: 16px 20px 0;
    background: ${T.panel};
    border-bottom: 1px solid ${T.line};
  }
  .title {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .title h1 {
    margin: 0;
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: ${T.text};
  }
  .title code {
    font-family: ${T.mono};
    font-size: 12.5px;
    color: ${T.text2};
    background: #f1f3f4;
    border-radius: 6px;
    padding: 2px 8px;
  }
  .title .draft {
    font-size: 12px;
    font-weight: 600;
    color: #b06000;
    background: #fef7e0;
    border-radius: 999px;
    padding: 2px 10px;
  }
  .meta {
    margin-top: 4px;
    font-size: 13px;
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  .tabs {
    display: flex;
    gap: 24px;
    margin-top: 12px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabs::-webkit-scrollbar {
    display: none;
  }
  .tabs button {
    appearance: none;
    position: relative;
    flex-shrink: 0;
    border: 0;
    background: none;
    padding: 8px 0 12px;
    font: inherit;
    font-size: 13.5px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
    white-space: nowrap;
  }
  .tabs button:hover {
    color: ${T.text};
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
    bottom: 0;
    height: 2px;
    background: ${T.brand};
    border-radius: 2px 2px 0 0;
  }
  .tabs button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .tabs .n {
    margin-left: 6px;
    font-size: 11.5px;
    color: ${T.text3};
  }
  .tabs .d {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    background: #f29900;
    vertical-align: middle;
  }
  .content {
    flex: 1;
    min-height: 0;
    padding: 16px;
    overflow: auto;
  }
  .content.fill {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .content.fill > * {
    flex: 1;
    min-height: 0;
  }
  .blank {
    display: grid;
    place-items: center;
    height: 100%;
    color: ${T.text2};
  }
  .err {
    margin: 16px;
    padding: 12px 14px;
    border-radius: 8px;
    font-size: 13px;
    color: #a50e0e;
    background: #fce8e6;
  }
`;

type TabKey = 'data' | 'columns' | 'metrics' | 'filters' | 'relationships' | 'time' | 'general' | 'graph';

export default function SemanticLayerPage() {
  const router = useRouter();
  const [domain, setDomain] = useState('qldt');
  const [tables, setTables] = useState<TableListItem[]>([]);
  const [tableName, setTableName] = useState<string | null>(null);
  const [data, setData] = useState<DatasetDict | null>(null);
  const [original, setOriginal] = useState<DatasetDict | null>(null);
  const [loadingTables, setLoadingTables] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('data');
  const [editorName, setEditorName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [refColumns, setRefColumns] = useState<Record<string, ColumnLite[]>>({});
  const refLoading = useRef<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [validating, setValidating] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);

  const validate = useCallback(async (d: string) => {
    setValidating(true);
    try {
      const res = await fetch(`/api/v1/dictionary/${d}/validate`);
      if (res.ok) setValidation(await res.json());
    } finally {
      setValidating(false);
    }
  }, []);
  useEffect(() => {
    validate(domain);
  }, [domain, validate]);

  useEffect(() => setEditorName(readName()), []);
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  const dirtyGeneral = useMemo(() => pick(data, GENERAL_FIELDS) !== pick(original, GENERAL_FIELDS), [data, original]);
  const dirtyTime = useMemo(() => pick(data, TIME_FIELDS) !== pick(original, TIME_FIELDS), [data, original]);
  const dirtyColumns = useMemo(() => JSON.stringify(data?.columns) !== JSON.stringify(original?.columns), [data, original]);
  const dirtyFilters = useMemo(() => JSON.stringify(data?.filters) !== JSON.stringify(original?.filters), [data, original]);
  const dirtyMetrics = useMemo(() => JSON.stringify(data?.metrics) !== JSON.stringify(original?.metrics), [data, original]);
  const dirtyParts = [
    dirtyColumns && 'Cột',
    dirtyMetrics && 'Đo lường',
    dirtyFilters && 'Điều kiện lọc',
    dirtyTime && 'Thời gian',
    dirtyGeneral && 'Thông tin chung',
  ].filter(Boolean) as string[];
  const dirty = dirtyParts.length > 0;

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const refreshTables = useCallback(async (d: string) => {
    setLoadingTables(true);
    try {
      const list = await listTables(d);
      setTables(list);
      return list;
    } catch (e) {
      setError(e.message);
      return [];
    } finally {
      setLoadingTables(false);
    }
  }, []);

  const openTable = useCallback(
    async (d: string, name: string) => {
      setLoading(true);
      setError(null);
      setEditing(null);
      try {
        const t = await getTable(d, name);
        setData(t);
        setOriginal(t);
        setTableName(name);
        router.replace({ query: { domain: d, table: name } }, undefined, { shallow: true });
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    },
    [router],
  );

  useEffect(() => {
    if (!router.isReady) return;
    const d = (router.query.domain as string) || 'qldt';
    setDomain(d);
    refreshTables(d).then((list) => {
      const wanted = router.query.table as string;
      const first = list.find((t) => t.dataset_name === wanted) || list.find((t) => t.dataset_name === 'SinhVien') || list[0];
      if (first) openTable(d, first.dataset_name);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  const confirmDiscard = (onOk: () => void) => {
    if (!dirty) return onOk();
    Modal.confirm({
      title: 'Bỏ thay đổi chưa lưu?',
      content: `Bảng ${data?.dataset_name} còn thay đổi chưa lưu (${dirtyParts.join(', ')}). Chuyển đi thì các thay đổi này mất.`,
      okText: 'Bỏ thay đổi',
      okButtonProps: { danger: true },
      cancelText: 'Ở lại',
      onOk,
    });
  };

  const loadRefColumns = useCallback(
    async (table: string) => {
      if (refColumns[table] || refLoading.current.has(table)) return refColumns[table] || [];
      refLoading.current.add(table);
      try {
        const cols = await listColumns(domain, table);
        setRefColumns((prev) => ({ ...prev, [table]: cols }));
        return cols;
      } catch (e) {
        message.error(e.message);
        return [];
      } finally {
        refLoading.current.delete(table);
      }
    },
    [domain, refColumns],
  );

  const patchGeneral = (patch: Partial<DatasetDict>) => setData((prev) => (prev ? { ...prev, ...patch } : prev));
  const patchColumn = (name: string, patch: Partial<ColumnDict>) =>
    setData((prev) => (prev ? { ...prev, columns: prev.columns.map((c) => (c.column_name === name ? { ...c, ...patch } : c)) } : prev));

  const onSave = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const saved = await saveTable(domain, data, editorName);
      setData(saved);
      setOriginal(saved);
      message.success(`Đã lưu ${saved.dataset_name}.`);
      refreshTables(domain);
      validate(domain);
    } catch (e) {
      Modal.error({ title: 'Chưa lưu được', content: e.message });
    } finally {
      setSaving(false);
    }
  };

  const onEditorName = (v: string) => {
    setEditorName(v);
    try {
      localStorage.setItem(NAME_KEY, v);
    } catch {
      // trình duyệt chặn lưu: tên chỉ giữ trong phiên này
    }
  };

  const openOther = (t: string) => confirmDiscard(() => openTable(domain, t));

  // "Đi tới" từ màn hình kiểm tra: mở đúng bảng, đúng tab, chọn sẵn mục cần sửa.
  const goTo = (target: Issue['target']) => {
    if (!target.table) return;
    const run = async () => {
      if (target.table !== tableName) await openTable(domain, target.table as string);
      setChecking(false);
      setTab((target.tab as TabKey) || 'general');
      setFocus(target.item);
      if (target.tab === 'columns' && target.item) setEditing(target.item);
    };
    if (target.table !== tableName) confirmDiscard(run);
    else run();
  };
  const editingColumn = data?.columns.find((c) => c.column_name === editing) || null;

  const tabs: { key: TabKey; label: string; n?: number; dirty?: boolean }[] = data
    ? [
        { key: 'data', label: 'Dữ liệu' },
        { key: 'columns', label: 'Cột', n: data.columns.length, dirty: dirtyColumns },
        { key: 'metrics', label: 'Đo lường', n: data.metrics.length, dirty: dirtyMetrics },
        { key: 'filters', label: 'Điều kiện lọc', n: data.filters.length, dirty: dirtyFilters },
        { key: 'relationships', label: 'Quan hệ' },
        { key: 'time', label: 'Thời gian', dirty: dirtyTime },
        { key: 'general', label: 'Thông tin chung', dirty: dirtyGeneral },
        { key: 'graph', label: 'Sơ đồ' },
      ]
    : [];

  let content: React.ReactNode = null;
  if (data) {
    if (tab === 'data')
      content = (
        <DataTab
          domain={domain}
          table={data.dataset_name}
          columns={data.columns}
          onEditColumn={(name) => setEditing(name)}
        />
      );
    else if (tab === 'columns')
      content = <ColumnsTab domain={domain} table={data.dataset_name} columns={data.columns} onOpen={(name) => setEditing(name)} />;
    else if (tab === 'metrics')
      content = (
        <MetricsTab
          key={data.dataset_name}
          domain={domain}
          table={data.dataset_name}
          metrics={data.metrics}
          filters={data.filters}
          columns={data.columns}
          focus={tab === 'metrics' ? focus : null}
          onChange={(metrics: MetricDef[]) => patchGeneral({ metrics })}
          onGoFilters={() => setTab('filters')}
        />
      );
    else if (tab === 'filters')
      content = (
        <FiltersTab
          key={data.dataset_name}
          domain={domain}
          table={data.dataset_name}
          filters={data.filters}
          columns={data.columns}
          metrics={data.metrics}
          focus={tab === 'filters' ? focus : null}
          onChange={(filters: FilterDef[]) => patchGeneral({ filters })}
          onMetrics={(metrics: MetricDef[]) => patchGeneral({ metrics })}
        />
      );
    else if (tab === 'relationships')
      content = (
        <RelationshipsTab
          domain={domain}
          table={data.dataset_name}
          datasetType={data.dataset_type}
          editorName={editorName}
          onOpenTable={openOther}
        />
      );
    else if (tab === 'time') content = <TimeTab key={data.dataset_name} domain={domain} data={data} onChange={patchGeneral} />;
    else if (tab === 'general') content = <GeneralTab data={data} onChange={patchGeneral} />;
    else if (tab === 'graph') content = <GraphTab domain={domain} table={data.dataset_name} editorName={editorName} onOpenTable={openOther} />;
  }
  const fill = tab === 'data' || tab === 'columns' || tab === 'metrics' || tab === 'filters' || tab === 'graph';

  return (
    <SimpleLayout>
      <App className="kb-admin">
        <Top>
          <span className="name">
            <ApartmentOutlined /> Semantic Layer
          </span>
          <span className="slash">/</span>
          <Select
            size="small"
            aria-label="Nguồn dữ liệu"
            value={domain}
            style={{ width: 96 }}
            options={DOMAINS.map((d) => ({ value: d, label: d }))}
            onChange={(d) =>
              confirmDiscard(() => {
                setDomain(d);
                setData(null);
                setOriginal(null);
                setRefColumns({});
                refreshTables(d).then((list) => list[0] && openTable(d, list[0].dataset_name));
              })
            }
          />
          <span className="sp" />
          {dirty && <span className="unsaved">Có thay đổi chưa lưu</span>}
          <Input
            size="small"
            style={{ width: 170 }}
            prefix={<UserOutlined style={{ color: T.text3 }} />}
            placeholder="Tên người sửa"
            aria-label="Tên người sửa"
            value={editorName}
            onChange={(e) => onEditorName(e.target.value)}
          />
          {data && (
            <a className="ghost" href={`/explore?domain=${domain}&root=${data.dataset_name}`}>
              <CompassOutlined /> Thử trong Khám phá
            </a>
          )}
          <button
            type="button"
            className={`ghost${checking ? ' on' : ''}`}
            onClick={() => setChecking(!checking)}
            title="Rà toàn bộ mô hình: tham chiếu bị gãy, cách gọi trùng, phần còn thiếu"
          >
            <SafetyCertificateOutlined /> Kiểm tra mô hình
            {validation && (validation.summary.error || validation.summary.warning) ? (
              <span className={`badge ${validation.summary.error ? 'err' : 'warn'}`}>
                {validation.summary.error || validation.summary.warning}
              </span>
            ) : null}
          </button>
          <button type="button" className="ghost" onClick={() => setTab('graph')} disabled={!data}>
            <DeploymentUnitOutlined /> Xem sơ đồ
          </button>
          <button type="button" className="save" disabled={!data || saving || (!dirty && data.saved)} onClick={onSave}>
            {saving ? 'Đang lưu…' : 'Lưu'}
          </button>
        </Top>
        <Body>
          <TableTree
            domain={domain}
            tables={tables}
            loading={loadingTables}
            selected={tableName}
            dirtyParts={dirtyParts}
            onSelect={(name) => name !== tableName && openOther(name)}
          />
          <Main>
            {error && <div className="err">{error}</div>}
            {checking ? (
              <ValidatorPanel
                data={validation}
                loading={validating}
                tableLabel={(t) => tables.find((x) => x.dataset_name === t)?.display_name || t}
                onRefresh={() => validate(domain)}
                onGo={goTo}
                onClose={() => setChecking(false)}
              />
            ) : !data ? (
              <div className="blank">{loading ? <Spin /> : 'Chọn một bảng ở cột bên trái.'}</div>
            ) : (
              <>
                <div className="head">
                  <div className="title">
                    <h1>{data.display_name || data.dataset_name}</h1>
                    <code>{data.dataset_name}</code>
                    {!data.saved && <span className="draft">Chưa lưu lần nào — đang là bản điền sẵn</span>}
                    {loading && <Spin size="small" />}
                  </div>
                  <div className="meta">
                    {(data.row_count || 0).toLocaleString('vi-VN')} dòng · {data.columns.length} cột
                    {data.saved && data.updated_at
                      ? ` · Lưu lần cuối ${new Date(data.updated_at + 'Z').toLocaleString('vi-VN')}${data.updated_by ? ` bởi ${data.updated_by}` : ''}`
                      : ''}
                  </div>
                  <div className="tabs" role="tablist" aria-label="Phần của bảng">
                    {tabs.map((t) => (
                      <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
                        {t.label}
                        {t.n !== undefined && <span className="n">{t.n}</span>}
                        {t.dirty && <span className="d" aria-label="có thay đổi chưa lưu" />}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={`content${fill ? ' fill' : ''}`}>{content}</div>
              </>
            )}
          </Main>
        </Body>
        <ColumnEditor
          open={!!editingColumn}
          domain={domain}
          table={data?.dataset_name || ''}
          column={editingColumn}
          columns={data?.columns || []}
          tables={tables}
          refColumns={refColumns}
          loadRefColumns={loadRefColumns}
          onChange={(patch) => editing && patchColumn(editing, patch)}
          onClose={() => setEditing(null)}
        />
      </App>
    </SimpleLayout>
  );
}
