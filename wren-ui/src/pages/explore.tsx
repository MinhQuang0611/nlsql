import { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { Select, message } from 'antd';
import { useRouter } from 'next/router';
import CaretRightOutlined from '@ant-design/icons/CaretRightOutlined';
import CompassOutlined from '@ant-design/icons/CompassOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import FieldPanel from '@/components/pages/explore/FieldPanel';
import FilterBar from '@/components/pages/explore/FilterBar';
import DataView from '@/components/pages/explore/DataView';
import ChartView from '@/components/pages/explore/ChartView';
import DrillDrawer from '@/components/pages/explore/DrillDrawer';
import SavedQueries, {
  SavedQuery,
} from '@/components/pages/explore/SavedQueries';
import { T } from '@/components/pages/explore/theme';
import {
  Dim,
  DrillResult,
  ExploreView,
  Fields,
  GraphNode,
  Query,
  Result,
  ResultColumn,
  api,
  dimKey,
  fromParams,
  toParams,
} from '@/components/pages/explore/types';

// Khám phá dữ liệu — bố cục theo Explore của Looker: thanh trên (tên trang, view, Chạy), bộ lọc trên cùng, bảng dữ liệu
// giữa, panel Trường bên phải. Số liệu tính đúng như chatbot (semantic/explore.py: cùng chỉ tiêu, cùng cây nối nhiều →
// một, cùng điều kiện mặc định của chủ đề).
const DOMAINS = ['qldt', 'tcns'];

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
  flex-wrap: wrap;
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
  .view .ant-select-selector {
    padding: 0 8px !important;
    border-radius: 6px !important;
  }
  .view .ant-select-selection-item {
    font-weight: 600;
  }
  .subject {
    font-size: 12px;
    color: ${T.text2};
    background: ${T.hover};
    border-radius: 999px;
    padding: 2px 10px;
  }
  .saved {
    max-width: 280px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 600;
    color: ${T.text2};
  }
  .saved::before {
    content: '·';
    margin-right: 10px;
    color: ${T.text3};
  }
  .sp {
    flex: 1;
  }
  .run {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 18px 0 14px;
    border: 0;
    border-radius: 999px;
    background: ${T.brand};
    color: #fff;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      transform 0.12s ${T.ease},
      box-shadow 0.12s ${T.ease};
  }
  .run:hover:not(:disabled) {
    background: ${T.brandHover};
  }
  .run:active:not(:disabled) {
    transform: scale(0.97);
  }
  .run:disabled {
    background: #e8eaed;
    color: ${T.text3};
    cursor: not-allowed;
  }
  .run:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  .run.due {
    box-shadow: 0 0 0 3px rgba(188, 38, 38, 0.18);
  }
`;

const Body = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  min-height: 0;
  .main {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    min-width: 0;
    padding: 16px;
    /* biểu đồ nhiều đo lường (small multiples) cao — cột giữa cuộn, bảng kết quả không bị đẩy mất */
    overflow-y: auto;
  }
  @media (max-width: 1000px) {
    grid-template-columns: minmax(0, 1fr);
    .main {
      order: 2;
      min-height: 640px;
    }
  }
`;

const emptyQuery = (root: string, view: string | null = null): Query => ({
  root,
  view,
  dimensions: [],
  metrics: [],
  filters: [],
  segments: [],
  sort: null,
  limit: 100,
  apply_defaults: true,
});

// So sánh truy vấn bỏ qua sắp xếp: đổi sắp xếp thì chạy lại ngay, không báo "đã đổi".
// So sánh truy vấn bỏ qua sắp xếp và cách xoay bảng (chỉ đổi cách hiện): đổi thì không báo "đã đổi".
const sig = (q: Query) =>
  JSON.stringify({ ...q, sort: null, pivot: null, calcs: null });

export default function Explore() {
  const router = useRouter();
  const [domain, setDomain] = useState('qldt');
  const [views, setViews] = useState<GraphNode[]>([]);
  const [subjects, setSubjects] = useState<ExploreView[] | null>(null);
  const [fields, setFields] = useState<Fields | null>(null);
  const [loadingFields, setLoadingFields] = useState(false);
  const [query, setQuery] = useState<Query>(emptyQuery(''));
  const [result, setResult] = useState<Result | null>(null);
  const [ranSig, setRanSig] = useState<string | null>(null);
  const [ranAt, setRanAt] = useState<Date | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedQuery | null>(null); // truy vấn đã lưu đang mở
  const booted = useRef(false);
  const autoRun = useRef(false);

  // Popup của antd vẽ ngoài trang → gắn class để cùng font với trang quản trị.
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  useEffect(() => {
    api<{ nodes: GraphNode[] }>(`/api/v1/dictionary/${domain}/graph`)
      .then((g) =>
        setViews(
          (g.nodes || [])
            .slice()
            .sort(
              (a, b) =>
                b.metrics.length - a.metrics.length ||
                a.label.localeCompare(b.label),
            ),
        ),
      )
      .catch(() => setViews([]));
    api<ExploreView[]>(`/api/v1/dictionary/${domain}/explore-views`)
      .then(setSubjects)
      .catch(() => setSubjects([]));
  }, [domain]);

  // Lần đầu: đọc truy vấn từ URL (link gửi cho nhau, nút "Mở trong Khám phá" của chatbot), không có thì mở chủ đề đầu
  // tiên (Hồ sơ sinh viên) — như Looker mở một explore, không mở một bảng.
  useEffect(() => {
    if (!router.isReady || booted.current) return;
    const fromUrl = fromParams(router.query);
    if (
      typeof router.query.domain === 'string' &&
      DOMAINS.includes(router.query.domain)
    )
      setDomain(router.query.domain);
    if (fromUrl?.root || fromUrl?.view) {
      booted.current = true;
      setQuery({
        ...emptyQuery(fromUrl.root || '', fromUrl.view || null),
        ...fromUrl,
      } as Query);
      autoRun.current = !!(
        fromUrl.dimensions?.length || fromUrl.metrics?.length
      );
    } else if (subjects?.length) {
      booted.current = true;
      setQuery(emptyQuery('', subjects[0].name));
    } else if (subjects && views.length) {
      booted.current = true;
      setQuery(
        emptyQuery((views.find((v) => v.name === 'SinhVien') || views[0]).name),
      );
    }
  }, [router.isReady, views, subjects]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!query.root && !query.view) return;
    setLoadingFields(true);
    setFields(null);
    const url = query.view
      ? `/api/v1/dictionary/${domain}/explore/views/${query.view}/fields`
      : `/api/v1/dictionary/${domain}/explore/${query.root}/fields`;
    api<Fields>(url)
      .then(setFields)
      .catch((e) => message.error(e.message))
      .finally(() => setLoadingFields(false));
  }, [domain, query.root, query.view]);

  const run = useCallback(
    async (q: Query = query) => {
      if ((!q.root && !q.view) || (!q.dimensions.length && !q.metrics.length))
        return;
      setRunning(true);
      setError(null);
      try {
        const r = await api<Result>(`/api/v1/dictionary/${domain}/explore`, {
          method: 'POST',
          body: JSON.stringify(q),
        });
        setResult(r);
        setRanSig(sig(q));
        setRanAt(new Date());
        router.replace(
          { pathname: router.pathname, query: toParams(q, domain) },
          undefined,
          { shallow: true },
        );
      } catch (e) {
        setError(e.message);
      } finally {
        setRunning(false);
      }
    },
    [query, domain, router],
  );

  useEffect(() => {
    if (
      autoRun.current &&
      fields &&
      (query.view ? fields.view === query.view : fields.root === query.root)
    ) {
      autoRun.current = false;
      run(query);
    }
  }, [fields]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl / ⌘ + Enter để chạy, như Looker.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run]);

  const patch = (p: Partial<Query>) => setQuery((q) => ({ ...q, ...p }));

  // Giá trị ô chọn: "v:<chủ đề>" hoặc tên bảng gốc (chế độ nâng cao, link cũ).
  const changeRoot = (value: string) => {
    const q = value.startsWith('v:')
      ? emptyQuery('', value.slice(2))
      : emptyQuery(value);
    setQuery({ ...q, limit: query.limit });
    setResult(null);
    setRanSig(null);
    setError(null);
    setSaved(null);
  };

  const openSaved = (s: SavedQuery) => {
    const q = {
      ...emptyQuery(s.query.root || '', s.query.view || null),
      ...s.query,
    } as Query;
    setSaved(s);
    setResult(null);
    setRanSig(null);
    setError(null);
    setQuery(q);
    // trường của chủ đề mới chưa nạp thì chạy khi nạp xong (autoRun), cùng chủ đề thì chạy luôn
    if ((q.view || null) === (query.view || null) && q.root === query.root)
      run(q);
    else autoRun.current = true;
  };

  const viewLabel = (q: Query) =>
    q.view
      ? subjects?.find((v) => v.name === q.view)?.label || q.view
      : views.find((v) => v.name === q.root)?.label || q.root;

  const changeDomain = (d: string) => {
    setDomain(d);
    setViews([]);
    setSubjects(null);
    setFields(null);
    setResult(null);
    setSaved(null);
    booted.current = false;
    setQuery(emptyQuery(''));
  };

  const toggleDim = (d: Dim) => {
    const key = dimKey(d);
    const has = query.dimensions.some((x) => dimKey(x) === key);
    patch({
      dimensions: has
        ? query.dimensions.filter((x) => dimKey(x) !== key)
        : [...query.dimensions, d],
    });
  };
  const toggleMetric = (name: string) =>
    patch({
      metrics: query.metrics.includes(name)
        ? query.metrics.filter((m) => m !== name)
        : [...query.metrics, name],
    });
  const toggleSegment = (table: string, filter: string) => {
    const has = query.segments.some(
      (s) => s.table === table && s.filter === filter,
    );
    patch({
      segments: has
        ? query.segments.filter(
            (s) => !(s.table === table && s.filter === filter),
          )
        : [...query.segments, { table, filter }],
    });
  };
  const addFilter = (table: string, column: string) => {
    if (query.filters.some((f) => f.table === table && f.column === column))
      return;
    patch({
      filters: [...query.filters, { table, column, op: '=', values: [] }],
    });
  };
  const clearAll = () =>
    patch({
      dimensions: [],
      metrics: [],
      filters: [],
      segments: [],
      sort: null,
    });

  const sortBy = (key: string) => {
    const cur = result?.sort;
    const dir: 'asc' | 'desc' =
      cur?.key === key
        ? cur.dir === 'desc'
          ? 'asc'
          : 'desc'
        : key.startsWith('m:')
          ? 'desc'
          : 'asc';
    const q = { ...query, sort: { key, dir } };
    setQuery(q);
    run(q);
  };

  // ── drill-down: bấm một con số → danh sách các dòng tạo nên nó ──
  const [drill, setDrill] = useState<{
    open: boolean;
    loading: boolean;
    error: string | null;
    data: DrillResult | null;
    context: { label: string; value: unknown }[];
    measure: { label: string; value: unknown } | null;
  }>({
    open: false,
    loading: false,
    error: null,
    data: null,
    context: [],
    measure: null,
  });

  const openDrill = async (
    values: { column: ResultColumn; value: string | number | boolean | null }[],
    measure: ResultColumn,
    value: string | number | boolean | null,
  ) => {
    const context = values.map((x) => ({
      label: x.column.label,
      value: x.value,
    }));
    setDrill({
      open: true,
      loading: true,
      error: null,
      data: null,
      context,
      measure: { label: measure.label, value },
    });
    try {
      const data = await api<DrillResult>(
        `/api/v1/dictionary/${domain}/explore/drill`,
        {
          method: 'POST',
          body: JSON.stringify({
            view: query.view,
            root: query.root,
            metric: measure.metric,
            row: values.map((x) => ({
              table: x.column.table,
              column: x.column.column,
              grain: x.column.grain || null,
              value: x.value,
            })),
            filters: query.filters,
            segments: query.segments,
            apply_defaults: query.apply_defaults,
            limit: 200,
          }),
        },
      );
      setDrill((s) => ({ ...s, loading: false, data }));
    } catch (e) {
      setDrill((s) => ({ ...s, loading: false, error: e.message }));
    }
  };

  // Danh sách chi tiết → truy vấn của bảng gốc (xem thô), để lọc / thêm cột / tải hết.
  const openDrillQuery = (d: DrillResult) => {
    const q: Query = {
      ...emptyQuery(d.query.root),
      dimensions: d.query.dimensions,
      filters: d.query.filters.map((f) => ({
        ...f,
        values: (f.values || []).map(String),
      })),
      segments: d.query.segments,
      apply_defaults: false,
      limit: 500,
    };
    setDrill((s) => ({ ...s, open: false }));
    setSaved(null);
    setResult(null);
    setRanSig(null);
    setQuery(q);
    autoRun.current = true;
  };

  // Phép tính trên bảng: chỉ đổi cách hiện (không chạy lại), ghi vào URL để gửi link vẫn giữ.
  const toggleCalc = (metric: string, type: 'pct' | 'delta') => {
    const cur = query.calcs || [];
    const has = cur.some((c) => c.metric === metric && c.type === type);
    const q = {
      ...query,
      calcs: has
        ? cur.filter((c) => !(c.metric === metric && c.type === type))
        : [...cur, { metric, type }],
    };
    setQuery(q);
    if (result)
      router.replace(
        { pathname: router.pathname, query: toParams(q, domain) },
        undefined,
        { shallow: true },
      );
  };

  // Dòng Tổng cần một truy vấn nữa (không chia nhóm) — chạy lại ngay như khi đổi sắp xếp.
  const setTotals = (totals: boolean) => {
    const q = { ...query, totals };
    setQuery(q);
    run(q);
  };

  const setPivot = (pivot: string | null) => {
    const q = { ...query, pivot };
    setQuery(q);
    if (result)
      router.replace(
        { pathname: router.pathname, query: toParams(q, domain) },
        undefined,
        { shallow: true },
      );
  };

  const removeColumn = (c: ResultColumn) => {
    if (c.kind === 'measure') toggleMetric(c.metric as string);
    else
      patch({
        dimensions: query.dimensions.filter(
          (d) =>
            !(
              d.table === c.table &&
              d.column === c.column &&
              (d.grain || null) === (c.grain || null)
            ),
        ),
      });
  };

  const stale = !!result && ranSig !== null && ranSig !== sig(query);
  const canRun =
    !!(query.root || query.view) &&
    (query.dimensions.length > 0 || query.metrics.length > 0);

  // Chủ đề trước (cách xem chuẩn, như danh sách explore của Looker); bảng gốc để xem thô từng bảng.
  const viewOptions = [
    {
      label: 'Chủ đề',
      options: (subjects || []).map((v) => ({
        value: `v:${v.name}`,
        label: v.label,
        title: `${v.measures} chỉ tiêu · ${v.dimensions} trường`,
      })),
    },
    {
      label: 'Bảng gốc (xem thô)',
      options: views
        .slice()
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((v) => ({ value: v.name, label: v.label })),
    },
  ].filter((g) => g.options.length);

  return (
    <SimpleLayout>
      <App className="kb-admin">
        <Top>
          <span className="name">
            <CompassOutlined /> Khám phá
          </span>
          <span className="slash">/</span>
          <Select
            className="view"
            showSearch
            optionFilterProp="label"
            aria-label="Chọn chủ đề"
            placeholder="Chọn chủ đề"
            value={query.view ? `v:${query.view}` : query.root || undefined}
            options={viewOptions}
            onChange={changeRoot}
            style={{ minWidth: 220 }}
            dropdownMatchSelectWidth={320}
          />
          {fields?.subject && !query.view && (
            <span className="subject">{fields.subject.label}</span>
          )}
          {saved && (
            <span className="saved" title={saved.description || saved.name}>
              {saved.name}
            </span>
          )}
          <span className="sp" />
          <SavedQueries
            domain={domain}
            query={query}
            canSave={canRun}
            viewLabel={viewLabel}
            current={saved}
            onOpen={openSaved}
            onSaved={setSaved}
          />
          <Select
            size="small"
            bordered={false}
            aria-label="Nguồn dữ liệu"
            value={domain}
            options={DOMAINS.map((d) => ({ value: d, label: `Nguồn: ${d}` }))}
            onChange={changeDomain}
            dropdownMatchSelectWidth={false}
          />
          <button
            type="button"
            className={`run${stale || (canRun && !result) ? ' due' : ''}`}
            disabled={!canRun || running}
            onClick={() => run()}
            title="Chạy (Ctrl + Enter)"
          >
            <CaretRightOutlined /> {running ? 'Đang chạy…' : 'Chạy'}
          </button>
        </Top>
        <Body>
          <div className="main">
            <FilterBar
              domain={domain}
              fields={fields}
              query={query}
              result={result}
              onChange={patch}
            />
            <ChartView result={result} stale={stale} />
            <DataView
              result={result}
              running={running}
              error={error}
              stale={stale}
              ranAt={ranAt}
              limit={query.limit}
              canRun={canRun}
              onLimit={(limit) => patch({ limit })}
              onSort={sortBy}
              onRemove={removeColumn}
              onRun={() => run()}
              pivot={query.pivot}
              onPivot={setPivot}
              onDrill={openDrill}
              calcs={query.calcs || []}
              onCalc={toggleCalc}
              totals={!!query.totals}
              onTotals={setTotals}
            />
          </div>
          <FieldPanel
            fields={fields}
            loading={loadingFields}
            query={query}
            onDim={toggleDim}
            onMetric={toggleMetric}
            onSegment={toggleSegment}
            onFilter={addFilter}
            onClear={clearAll}
            semanticHref={
              query.view
                ? `/business-rules?tab=subjects&domain=${domain}`
                : `/semantic-layer?domain=${domain}&table=${query.root}`
            }
          />
        </Body>
        <DrillDrawer
          open={drill.open}
          loading={drill.loading}
          error={drill.error}
          data={drill.data}
          context={drill.context}
          measure={drill.measure}
          onClose={() => setDrill((s) => ({ ...s, open: false }))}
          onOpenQuery={openDrillQuery}
        />
      </App>
    </SimpleLayout>
  );
}
