import { useCallback, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import {
  Button,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Spin,
  message,
} from 'antd';
import { useRouter } from 'next/router';
import DashboardOutlined from '@ant-design/icons/DashboardOutlined';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import AppstoreAddOutlined from '@ant-design/icons/AppstoreAddOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import Tile, { TileDef, TileViz } from '@/components/pages/dashboard/Tile';
import Filters, { DashFilter } from '@/components/pages/dashboard/Filters';
import { VIZ } from '@/components/pages/explore/ChartView';
import { SavedQuery } from '@/components/pages/explore/SavedQueries';
import { T } from '@/components/pages/explore/theme';
import { ExploreView, GraphNode, api } from '@/components/pages/explore/types';
import { editorName } from '@/components/pages/knowledgeBase/ui';

// Dashboard — như dashboard của Looker: một trang nhiều ô, mỗi ô là một truy vấn đã lưu ở trang Khám phá, hiện thành
// biểu đồ / số liệu / bảng. Lưới 2 cột (ô nửa hàng hoặc cả hàng). Số liệu luôn chạy mới qua cùng bộ máy chatbot dùng.
// API /api/v1/dashboards (bố cục), /api/v1/saved-queries (truy vấn), /api/v1/dictionary/{domain}/explore (số liệu).
const DOMAINS = ['qldt', 'tcns'];

interface Dash {
  id: number;
  name: string;
  description: string | null;
  tiles: TileDef[];
  filters?: DashFilter[];
  updated_at: string;
}

const App = styled.div`
  min-height: calc(100vh - 48px);
  background: ${T.canvas};
  color: ${T.text};
  -webkit-font-smoothing: antialiased;
`;

const Top = styled.header`
  position: sticky;
  top: 0;
  z-index: 5;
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
  .pick .ant-select-selection-item {
    font-weight: 600;
  }
  .sp {
    flex: 1;
  }
  .btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 14px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: ${T.panel};
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .btn:hover:not(:disabled) {
    background: ${T.hover};
  }
  .btn:active:not(:disabled) {
    transform: scale(0.97);
  }
  .btn:disabled {
    color: ${T.text3};
    cursor: not-allowed;
  }
  .btn.primary {
    border-color: ${T.brand};
    background: ${T.brand};
    color: #fff;
    font-weight: 600;
  }
  .btn.primary:hover:not(:disabled) {
    background: ${T.brandHover};
  }
  .btn.sq {
    width: 34px;
    padding: 0;
    justify-content: center;
  }
  .btn:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
`;

const Main = styled.main`
  padding: 16px;
  .desc {
    margin: 0 0 14px;
    font-size: 13.5px;
    color: ${T.text2};
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    align-items: start;
  }
  @media (max-width: 900px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .blank {
    display: grid;
    place-items: center;
    min-height: 360px;
    border: 1px dashed #c4c7c5;
    border-radius: 12px;
    background: ${T.panel};
    text-align: center;
    color: ${T.text2};
    font-size: 14px;
    padding: 24px;
  }
  .blank h3 {
    margin: 0 0 6px;
    font-size: 17px;
    font-weight: 600;
    color: ${T.text};
  }
  .blank .acts {
    margin-top: 14px;
    display: flex;
    gap: 8px;
    justify-content: center;
  }
`;

const uid = () => Math.random().toString(36).slice(2, 10);

export default function Dashboards() {
  const router = useRouter();
  const [domain, setDomain] = useState('qldt');
  const [dashes, setDashes] = useState<Dash[] | null>(null);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [saved, setSaved] = useState<SavedQuery[]>([]);
  const [subjects, setSubjects] = useState<ExploreView[]>([]);
  const [tables, setTables] = useState<GraphNode[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [nameModal, setNameModal] = useState<'create' | 'rename' | null>(null);
  const [form, setForm] = useState({ name: '', description: '' });
  const [addOpen, setAddOpen] = useState(false);
  const [add, setAdd] = useState<{
    saved_query_id?: number;
    title: string;
    viz: TileViz;
    w: 1 | 2;
  }>({
    title: '',
    viz: 'auto',
    w: 1,
  });

  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  const load = useCallback(async () => {
    const [d, s] = await Promise.all([
      api<Dash[]>(`/api/v1/dashboards?domain=${domain}`).catch(
        () => [] as Dash[],
      ),
      api<SavedQuery[]>(`/api/v1/saved-queries?domain=${domain}`).catch(
        () => [] as SavedQuery[],
      ),
    ]);
    setDashes(d);
    setSaved(s);
    return d;
  }, [domain]);

  useEffect(() => {
    setDashes(null);
    load().then((d) => {
      const want = Number(router.query.id);
      setCurrentId(d.find((x) => x.id === want)?.id ?? d[0]?.id ?? null);
    });
    api<ExploreView[]>(`/api/v1/dictionary/${domain}/explore-views`)
      .then(setSubjects)
      .catch(() => setSubjects([]));
    api<{ nodes: GraphNode[] }>(`/api/v1/dictionary/${domain}/graph`)
      .then((g) => setTables(g.nodes || []))
      .catch(() => setTables([]));
  }, [domain]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = dashes?.find((d) => d.id === currentId) || null;
  const savedById = useMemo(
    () => Object.fromEntries(saved.map((s) => [s.id, s])),
    [saved],
  );

  // ── bộ lọc chung: giá trị đang chọn (tạm) khởi từ giá trị mặc định đã lưu của dashboard ──
  const [filterValues, setFilterValues] = useState<Record<string, string[]>>(
    {},
  );
  const [viewTables, setViewTables] = useState<Record<string, string[]>>({});
  useEffect(() => {
    setFilterValues(
      Object.fromEntries(
        (current?.filters || []).map((f) => [f.id, f.values || []]),
      ),
    );
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bảng của từng chủ đề / bảng gốc mà các ô dùng — để biết bộ lọc áp được cho ô nào.
  const tableKey = (s?: SavedQuery) =>
    !s ? '' : s.query.view ? `v:${s.query.view}` : `r:${s.query.root}`;
  useEffect(() => {
    const keys = Array.from(
      new Set(
        (current?.tiles || [])
          .map((t) => tableKey(savedById[t.saved_query_id]))
          .filter(Boolean),
      ),
    ).filter((k) => !viewTables[k]);
    keys.forEach((k) => {
      const url = k.startsWith('v:')
        ? `/api/v1/dictionary/${domain}/explore/views/${k.slice(2)}/fields`
        : `/api/v1/dictionary/${domain}/explore/${k.slice(2)}/fields`;
      api<{ tables: { name: string }[] }>(url)
        .then((f) =>
          setViewTables((m) => ({ ...m, [k]: f.tables.map((t) => t.name) })),
        )
        .catch(() => setViewTables((m) => ({ ...m, [k]: [] })));
    });
  }, [current, savedById, domain]); // eslint-disable-line react-hooks/exhaustive-deps

  const tileFilters = (s?: SavedQuery) => {
    const tables = viewTables[tableKey(s)];
    const active = (current?.filters || []).filter(
      (f) => (filterValues[f.id] || []).length,
    );
    if (!s || !tables) return { filters: [], ignored: [] as string[] };
    return {
      filters: active
        .filter((f) => tables.includes(f.table))
        .map((f) => ({
          table: f.table,
          column: f.column,
          values: filterValues[f.id],
          label: f.label,
        })),
      ignored: active
        .filter((f) => !tables.includes(f.table))
        .map((f) => f.label),
    };
  };
  const filtersDirty = (current?.filters || []).some(
    (f) =>
      JSON.stringify(filterValues[f.id] || []) !==
      JSON.stringify(f.values || []),
  );
  const viewLabel = (s?: SavedQuery) =>
    !s
      ? ''
      : s.query.view
        ? subjects.find((v) => v.name === s.query.view)?.label || s.query.view
        : tables.find((t) => t.name === s.query.root)?.label || s.query.root;

  const pick = (id: number) => {
    setCurrentId(id);
    router.replace(
      { pathname: router.pathname, query: { id: String(id), domain } },
      undefined,
      { shallow: true },
    );
  };

  // Mọi thay đổi bố cục lưu ngay (như Looker lưu khi sửa ô), hiển thị lạc quan rồi đồng bộ lại.
  const persist = async (d: Dash, patch: Partial<Dash>) => {
    const next = { ...d, ...patch };
    setDashes((all) => (all || []).map((x) => (x.id === d.id ? next : x)));
    try {
      await api(`/api/v1/dashboards/${d.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: next.name,
          description: next.description,
          tiles: next.tiles,
          filters: next.filters || [],
          created_by: editorName(),
        }),
      });
    } catch (e) {
      message.error(e.message);
      load();
    }
  };

  const submitName = async () => {
    if (!form.name.trim()) return message.error('Đặt tên dashboard.');
    try {
      if (nameModal === 'create') {
        const d = await api<Dash>(`/api/v1/dashboards?domain=${domain}`, {
          method: 'POST',
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.description.trim() || null,
            tiles: [],
            created_by: editorName(),
          }),
        });
        await load();
        pick(d.id);
        message.success('Đã tạo dashboard.');
      } else if (current) {
        await persist(current, {
          name: form.name.trim(),
          description: form.description.trim() || null,
        });
        message.success('Đã đổi tên.');
      }
      setNameModal(null);
    } catch (e) {
      message.error(e.message);
    }
  };

  const remove = async () => {
    if (!current) return;
    try {
      await api(`/api/v1/dashboards/${current.id}`, { method: 'DELETE' });
      const d = await load();
      setCurrentId(d[0]?.id ?? null);
      message.success('Đã xoá dashboard.');
    } catch (e) {
      message.error(e.message);
    }
  };

  const addTile = async () => {
    if (!current || !add.saved_query_id)
      return message.error('Chọn một truy vấn đã lưu.');
    const tile: TileDef = {
      id: uid(),
      saved_query_id: add.saved_query_id,
      title: add.title.trim() || null,
      viz: add.viz,
      w: add.w,
    };
    await persist(current, { tiles: [...current.tiles, tile] });
    setAddOpen(false);
    setAdd({ title: '', viz: 'auto', w: 1 });
  };

  const changeTile = (t: TileDef) =>
    current &&
    persist(current, {
      tiles: current.tiles.map((x) => (x.id === t.id ? t : x)),
    });
  const moveTile = (i: number, dir: -1 | 1) => {
    if (!current) return;
    const tiles = current.tiles.slice();
    const j = i + dir;
    if (j < 0 || j >= tiles.length) return;
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    persist(current, { tiles });
  };
  const removeTile = (id: string) =>
    current &&
    persist(current, { tiles: current.tiles.filter((x) => x.id !== id) });

  return (
    <SimpleLayout>
      <App className="kb-admin">
        <Top>
          <span className="name">
            <DashboardOutlined /> Dashboard
          </span>
          {!!dashes?.length && (
            <>
              <span className="slash">/</span>
              <Select
                className="pick"
                showSearch
                optionFilterProp="label"
                aria-label="Chọn dashboard"
                value={currentId ?? undefined}
                options={dashes.map((d) => ({ value: d.id, label: d.name }))}
                onChange={pick}
                style={{ minWidth: 240 }}
              />
            </>
          )}
          <button
            type="button"
            className="btn sq"
            aria-label="Tạo dashboard"
            title="Tạo dashboard"
            onClick={() => {
              setForm({ name: '', description: '' });
              setNameModal('create');
            }}
          >
            <PlusOutlined />
          </button>
          <span className="sp" />
          <Select
            size="small"
            bordered={false}
            aria-label="Nguồn dữ liệu"
            value={domain}
            options={DOMAINS.map((d) => ({ value: d, label: `Nguồn: ${d}` }))}
            onChange={setDomain}
            dropdownMatchSelectWidth={false}
          />
          {current && (
            <>
              <button
                type="button"
                className="btn sq"
                title="Đổi tên"
                aria-label="Đổi tên dashboard"
                onClick={() => {
                  setForm({
                    name: current.name,
                    description: current.description || '',
                  });
                  setNameModal('rename');
                }}
              >
                <EditOutlined />
              </button>
              <Popconfirm
                title={`Xoá dashboard “${current.name}”? Truy vấn đã lưu vẫn giữ.`}
                okText="Xoá"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={remove}
              >
                <button
                  type="button"
                  className="btn sq"
                  title="Xoá dashboard"
                  aria-label="Xoá dashboard"
                >
                  <DeleteOutlined />
                </button>
              </Popconfirm>
              <button
                type="button"
                className="btn"
                onClick={() => setRefresh((n) => n + 1)}
                disabled={!current.tiles.length}
              >
                <ReloadOutlined /> Làm mới
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => setAddOpen(true)}
              >
                <AppstoreAddOutlined /> Thêm ô
              </button>
            </>
          )}
        </Top>
        {current && (
          <Filters
            domain={domain}
            filters={current.filters || []}
            values={filterValues}
            subjects={subjects}
            dirty={filtersDirty}
            onValues={(id, vals) =>
              setFilterValues((v) => ({ ...v, [id]: vals }))
            }
            onAdd={(f) =>
              persist(current, { filters: [...(current.filters || []), f] })
            }
            onRemove={(id) => {
              setFilterValues((v) => {
                const n = { ...v };
                delete n[id];
                return n;
              });
              persist(current, {
                filters: (current.filters || []).filter((f) => f.id !== id),
              });
            }}
            onSaveDefaults={() =>
              persist(current, {
                filters: (current.filters || []).map((f) => ({
                  ...f,
                  values: filterValues[f.id] || [],
                })),
              }).then(() =>
                message.success('Đã lưu giá trị mặc định của bộ lọc.'),
              )
            }
          />
        )}
        <Main>
          {dashes === null ? (
            <div className="blank">
              <Spin />
            </div>
          ) : !current ? (
            <div className="blank">
              <div>
                <h3>Chưa có dashboard nào</h3>
                Gom các truy vấn đã lưu ở trang Khám phá thành một trang báo cáo
                — mở là thấy số mới nhất.
                <div className="acts">
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setForm({ name: '', description: '' });
                      setNameModal('create');
                    }}
                  >
                    Tạo dashboard
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {current.description && (
                <p className="desc">{current.description}</p>
              )}
              {current.tiles.length ? (
                <div className="grid">
                  {current.tiles.map((t, i) => (
                    <Tile
                      key={t.id}
                      tile={t}
                      saved={savedById[t.saved_query_id]}
                      domain={domain}
                      viewLabel={viewLabel(savedById[t.saved_query_id])}
                      refresh={refresh}
                      {...tileFilters(savedById[t.saved_query_id])}
                      first={i === 0}
                      last={i === current.tiles.length - 1}
                      onChange={changeTile}
                      onMove={(dir) => moveTile(i, dir)}
                      onRemove={() => removeTile(t.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="blank">
                  <div>
                    <h3>Dashboard đang trống</h3>
                    {saved.length
                      ? 'Thêm ô từ các truy vấn đã lưu ở trang Khám phá.'
                      : 'Chưa có truy vấn đã lưu — vào Khám phá, chọn trường, chạy rồi bấm Lưu.'}
                    <div className="acts">
                      {saved.length ? (
                        <Button
                          type="primary"
                          icon={<AppstoreAddOutlined />}
                          onClick={() => setAddOpen(true)}
                        >
                          Thêm ô
                        </Button>
                      ) : (
                        <Button type="primary" href="/explore">
                          Mở Khám phá
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </Main>

        <Modal
          title={nameModal === 'create' ? 'Tạo dashboard' : 'Đổi tên dashboard'}
          visible={!!nameModal}
          onCancel={() => setNameModal(null)}
          onOk={submitName}
          okText={nameModal === 'create' ? 'Tạo' : 'Lưu'}
          cancelText="Huỷ"
          destroyOnClose
        >
          <label
            style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 }}
          >
            Tên
            <Input
              autoFocus
              maxLength={255}
              placeholder="ví dụ: Tình hình đào tạo đầu kỳ"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              onPressEnter={submitName}
            />
          </label>
          <label
            style={{
              display: 'grid',
              gap: 6,
              fontSize: 13,
              fontWeight: 500,
              marginTop: 14,
            }}
          >
            Mô tả (tuỳ chọn)
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 4 }}
              value={form.description}
              onChange={(e) =>
                setForm((f) => ({ ...f, description: e.target.value }))
              }
            />
          </label>
        </Modal>

        <Modal
          title="Thêm ô"
          visible={addOpen}
          onCancel={() => setAddOpen(false)}
          onOk={addTile}
          okText="Thêm"
          cancelText="Huỷ"
          okButtonProps={{ disabled: !add.saved_query_id }}
          destroyOnClose
        >
          <label
            style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 }}
          >
            Truy vấn đã lưu
            <Select
              showSearch
              optionFilterProp="label"
              placeholder={
                saved.length ? 'chọn truy vấn' : 'chưa có truy vấn đã lưu'
              }
              value={add.saved_query_id}
              options={saved.map((s) => ({
                value: s.id,
                label: `${s.name} · ${viewLabel(s)}`,
              }))}
              onChange={(v: number) =>
                setAdd((a) => ({ ...a, saved_query_id: v }))
              }
            />
          </label>
          <label
            style={{
              display: 'grid',
              gap: 6,
              fontSize: 13,
              fontWeight: 500,
              marginTop: 14,
            }}
          >
            Tiêu đề ô (tuỳ chọn — mặc định là tên truy vấn)
            <Input
              value={add.title}
              onChange={(e) => setAdd((a) => ({ ...a, title: e.target.value }))}
            />
          </label>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto',
              gap: 14,
              marginTop: 14,
            }}
          >
            <label
              style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 }}
            >
              Kiểu hiển thị
              <Select
                value={add.viz}
                options={[
                  ...VIZ.map((v) => ({ value: v.key, label: v.label })),
                  { value: 'table', label: 'Bảng' },
                ]}
                onChange={(viz: TileViz) => setAdd((a) => ({ ...a, viz }))}
              />
            </label>
            <div
              style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 }}
            >
              Độ rộng
              <Radio.Group
                optionType="button"
                value={add.w}
                onChange={(e) => setAdd((a) => ({ ...a, w: e.target.value }))}
                options={[
                  { value: 1, label: 'Nửa hàng' },
                  { value: 2, label: 'Cả hàng' },
                ]}
              />
            </div>
          </div>
        </Modal>
      </App>
    </SimpleLayout>
  );
}
