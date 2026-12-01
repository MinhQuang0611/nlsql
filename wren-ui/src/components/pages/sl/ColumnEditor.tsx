import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Checkbox, Drawer, Input, Select, Spin, Switch } from 'antd';
import SearchOutlined from '@ant-design/icons/SearchOutlined';
import LockOutlined from '@ant-design/icons/LockOutlined';
import {
  AGGREGATIONS,
  ColumnDict,
  ColumnLite,
  SEMANTIC_ROLES,
  TableListItem,
  ValuesOut,
  getValues,
} from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';
import { Glyph, roleOf } from './roles';

// Ngăn sửa một cột (trượt từ phải, như panel chi tiết của Cube / Looker): tên và vai trò, mô tả cho chatbot, khoá và
// bảng tham chiếu, kiểu và đơn vị, giá trị và cách gọi từng giá trị. Mọi thay đổi đổ về trang (chưa lưu đến khi bấm Lưu).
const ENUM_LIMIT = 50;

const Body = styled.div`
  display: grid;
  gap: 0;
  color: ${T.text};
  section {
    padding: 16px 20px;
    border-bottom: 1px solid ${T.line};
  }
  section:last-child {
    border-bottom: 0;
  }
  h3 {
    margin: 0 0 12px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .f {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 6px;
    margin-bottom: 12px;
  }
  .f:last-child {
    margin-bottom: 0;
  }
  .f > span {
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
  }
  .f small {
    font-size: 12px;
    color: ${T.text3};
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
    gap: 12px;
  }
  .keys {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .key {
    appearance: none;
    height: 30px;
    padding: 0 12px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    color: ${T.text2};
    cursor: pointer;
  }
  .key[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
    border-color: #aecbfa;
  }
  .key:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 0;
    font-size: 13px;
  }
  .row small {
    display: block;
    font-size: 12px;
    color: ${T.text3};
  }
  .vals {
    border: 1px solid ${T.line};
    border-radius: 8px;
    overflow: hidden;
  }
  .vh,
  .vr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 64px minmax(0, 1.4fr);
    gap: 8px;
    align-items: center;
    padding: 6px 10px;
  }
  .vh {
    font-size: 11.5px;
    font-weight: 600;
    color: ${T.text3};
    background: #f8f9fa;
    border-bottom: 1px solid ${T.line};
  }
  .vr + .vr {
    border-top: 1px solid ${T.lineSoft};
  }
  .vr .v {
    min-width: 0;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .vr .v small {
    display: block;
    font-size: 11.5px;
    color: ${T.text3};
  }
  .vr .n {
    font-size: 12px;
    text-align: right;
    color: ${T.text2};
    font-variant-numeric: tabular-nums;
  }
  .vlist {
    max-height: 360px;
    overflow-y: auto;
  }
  .note {
    font-size: 12.5px;
    color: ${T.text3};
  }
`;

interface Props {
  open: boolean;
  domain: string;
  table: string;
  column: ColumnDict | null;
  columns: ColumnDict[];
  tables: TableListItem[];
  refColumns: Record<string, ColumnLite[]>;
  loadRefColumns: (table: string) => Promise<ColumnLite[]>;
  onChange: (patch: Partial<ColumnDict>) => void;
  onClose: () => void;
}

export default function ColumnEditor(p: Props) {
  const c = p.column;
  const [vals, setVals] = useState<ValuesOut | null>(null);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const labelDefault = p.columns.find((x) => x.semantic_role === 'label' && x.column_name !== c?.column_name)?.column_name;
  const [labelColumn, setLabelColumn] = useState<string | undefined>(undefined);

  useEffect(() => {
    setQ('');
    setVals(null);
    setLabelColumn(c?.semantic_role === 'key' ? labelDefault : undefined);
  }, [c?.column_name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!p.open || !c || c.is_pii) return;
    const t = setTimeout(() => {
      setLoading(true);
      getValues(p.domain, p.table, c.column_name, { q: q || undefined, labelColumn, limit: ENUM_LIMIT })
        .then(setVals)
        .catch(() => setVals(null))
        .finally(() => setLoading(false));
    }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [p.open, p.domain, p.table, c?.column_name, c?.is_pii, q, labelColumn]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (c?.referenced_table) p.loadRefColumns(c.referenced_table);
  }, [c?.referenced_table]); // eslint-disable-line react-hooks/exhaustive-deps

  const aliases = c?.value_aliases || {};
  const rows = useMemo(() => {
    const out: { key: string; value: unknown; label: unknown; count: number | null }[] = [];
    const seen = new Set<string>();
    (vals?.values || []).forEach((v) => {
      const key = String(v.value);
      seen.add(key);
      out.push({ key, value: v.value, label: v.label, count: v.count });
    });
    if (!q)
      Object.keys(aliases).forEach((key) => {
        if (!seen.has(key)) out.push({ key, value: key, label: null, count: null });
      });
    return out;
  }, [vals, aliases, q]);

  if (!c) return <Drawer visible={p.open} onClose={p.onClose} width={560} />;

  const setAlias = (key: string, list: string[]) => {
    const next = { ...aliases };
    if (list.length) next[key] = list;
    else delete next[key];
    p.onChange({ value_aliases: next });
  };
  const enumAllowed = vals ? vals.distinct <= ENUM_LIMIT && !q : (c.sample_values || []).length > 0;
  const role = roleOf(c.semantic_role);

  return (
    <Drawer
      visible={p.open}
      onClose={p.onClose}
      width={560}
      bodyStyle={{ padding: 0 }}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Glyph dataType={c.data_type} role={c.semantic_role} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{c.display_name || c.column_name}</div>
            <div style={{ fontFamily: T.mono, fontSize: 12, color: T.text2, fontWeight: 400 }}>
              {p.table}.{c.column_name} · {c.data_type}
            </div>
          </div>
          <span
            style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600, color: role.fg, background: role.bg, borderRadius: 999, padding: '2px 10px' }}
          >
            {role.label}
          </span>
        </div>
      }
    >
      <Body>
        <section aria-labelledby="ce-name">
          <h3 id="ce-name">Tên và vai trò</h3>
          <label className="f">
            <span>Tên hiển thị</span>
            <Input
              value={c.display_name || ''}
              placeholder={c.vi_name_excel || 'ví dụ: Trạng thái học'}
              onChange={(e) => p.onChange({ display_name: e.target.value })}
            />
          </label>
          <div className="two">
            <label className="f">
              <span>Vai trò</span>
              <Select
                allowClear
                placeholder="Chọn vai trò"
                value={c.semantic_role || undefined}
                options={SEMANTIC_ROLES}
                onChange={(v) => p.onChange({ semantic_role: v || null })}
              />
            </label>
            <label className="f">
              <span>Thuật ngữ nghiệp vụ</span>
              <Input value={c.business_term || ''} onChange={(e) => p.onChange({ business_term: e.target.value })} />
            </label>
          </div>
        </section>

        <section aria-labelledby="ce-ai">
          <h3 id="ce-ai">Cho chatbot hiểu</h3>
          <label className="f">
            <span>Mô tả</span>
            <Input.TextArea
              autoSize={{ minRows: 3, maxRows: 8 }}
              value={c.description || ''}
              placeholder="Cột này chứa gì, khi nào dùng, giá trị đặc biệt nghĩa là gì"
              onChange={(e) => p.onChange({ description: e.target.value })}
            />
          </label>
          <label className="f">
            <span>Cách người dùng gọi</span>
            <Select
              mode="tags"
              open={false}
              tokenSeparators={[',']}
              placeholder="gõ rồi Enter, ví dụ: tình trạng học, còn học"
              value={c.synonyms}
              onChange={(v: string[]) => p.onChange({ synonyms: v })}
            />
          </label>
        </section>

        <section aria-labelledby="ce-keys">
          <h3 id="ce-keys">Khoá và tham chiếu</h3>
          <div className="keys" role="group" aria-label="Loại khoá">
            {(
              [
                ['is_pk', 'Khoá chính'],
                ['is_fk', 'Khoá ngoại'],
                ['is_unique', 'Không trùng'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" className="key" aria-pressed={!!c[k]} onClick={() => p.onChange({ [k]: !c[k] })}>
                {label}
              </button>
            ))}
          </div>
          <div className="two" style={{ marginTop: 12 }}>
            <label className="f">
              <span>Bảng tham chiếu</span>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="không có"
                value={c.referenced_table || undefined}
                options={p.tables.map((t) => ({ value: t.dataset_name, label: `${t.display_name || t.excel_desc || t.dataset_name} · ${t.dataset_name}` }))}
                onChange={(v) => {
                  if (v) p.loadRefColumns(v);
                  p.onChange({ referenced_table: v || null, referenced_column: null, is_fk: Boolean(v) || c.is_fk });
                }}
              />
            </label>
            <label className="f">
              <span>Cột tham chiếu</span>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                disabled={!c.referenced_table}
                value={c.referenced_column || undefined}
                options={(p.refColumns[c.referenced_table || ''] || []).map((x) => ({
                  value: x.column_name,
                  label: `${x.display_name || x.column_name} · ${x.column_name}`,
                }))}
                onChange={(v) => p.onChange({ referenced_column: v || null })}
              />
            </label>
          </div>
        </section>

        <section aria-labelledby="ce-type">
          <h3 id="ce-type">Kiểu và đơn vị</h3>
          <div className="two">
            <label className="f">
              <span>Đơn vị</span>
              <Input value={c.unit || ''} placeholder="điểm, tín chỉ…" onChange={(e) => p.onChange({ unit: e.target.value })} />
            </label>
            <label className="f">
              <span>Giá trị mặc định</span>
              <Input value={c.default_value || ''} onChange={(e) => p.onChange({ default_value: e.target.value })} />
            </label>
          </div>
          <label className="f">
            <span>Kiểu thời gian</span>
            <Select
              allowClear
              placeholder="không phải cột thời gian"
              value={c.temporal_kind || undefined}
              options={[
                { value: 'date', label: 'Ngày' },
                { value: 'timestamp', label: 'Ngày giờ' },
              ]}
              onChange={(v) => p.onChange({ temporal_kind: v || null })}
            />
          </label>
          <div className="f">
            <span>Phép gom được dùng</span>
            <Checkbox.Group
              options={AGGREGATIONS}
              value={c.aggregations}
              onChange={(v) => p.onChange({ aggregations: v as ColumnDict['aggregations'] })}
            />
          </div>
          <div className="row">
            <span>
              Có thể để trống
              <small>Cột cho phép giá trị rỗng.</small>
            </span>
            <Switch checked={c.nullable} onChange={(v) => p.onChange({ nullable: v })} aria-label="Có thể để trống" />
          </div>
          <div className="row">
            <span>
              <LockOutlined /> Thông tin cá nhân
              <small>Bị che khi xem dữ liệu; khi bật bảo vệ thì chỉ dùng để lọc / đếm.</small>
            </span>
            <Switch checked={c.is_pii} onChange={(v) => p.onChange({ is_pii: v })} aria-label="Thông tin cá nhân" />
          </div>
        </section>

        <section aria-labelledby="ce-vals">
          <h3 id="ce-vals">Giá trị và cách gọi</h3>
          {c.is_pii ? (
            <div className="note">
              <LockOutlined /> Cột thông tin cá nhân — không liệt kê giá trị.
            </div>
          ) : (
            <>
              <div className="row" style={{ paddingTop: 0 }}>
                <span>
                  Danh sách giá trị cố định
                  <small>
                    {vals ? `${vals.distinct.toLocaleString('vi-VN')} giá trị khác nhau` : 'Đang đếm…'}
                    {vals && vals.distinct > ENUM_LIMIT ? ` — quá ${ENUM_LIMIT} nên không coi là danh sách cố định` : ''}
                  </small>
                </span>
                <Switch
                  checked={c.is_enum}
                  disabled={!c.is_enum && !enumAllowed}
                  aria-label="Danh sách giá trị cố định"
                  onChange={(on) =>
                    p.onChange(on ? { is_enum: true, sample_values: vals ? vals.values.map((v) => v.value) : c.sample_values } : { is_enum: false })
                  }
                />
              </div>
              <div className="two" style={{ marginBottom: 10 }}>
                <Input
                  allowClear
                  size="small"
                  prefix={<SearchOutlined style={{ color: T.text3 }} />}
                  placeholder="Tìm giá trị"
                  aria-label="Tìm giá trị"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
                <Select
                  allowClear
                  size="small"
                  placeholder="Cột nhãn (tuỳ chọn)"
                  aria-label="Cột nhãn"
                  value={labelColumn}
                  options={p.columns
                    .filter((x) => x.column_name !== c.column_name)
                    .map((x) => ({ value: x.column_name, label: x.display_name || x.column_name }))}
                  onChange={(v) => setLabelColumn(v)}
                />
              </div>
              <div className="vals">
                <div className="vh">
                  <span>Giá trị</span>
                  <span style={{ textAlign: 'right' }}>Số dòng</span>
                  <span>Người dùng gọi là</span>
                </div>
                <div className="vlist">
                  {loading && !rows.length ? (
                    <div style={{ padding: 16, textAlign: 'center' }}>
                      <Spin size="small" />
                    </div>
                  ) : rows.length ? (
                    rows.map((r) => (
                      <div className="vr" key={r.key}>
                        <span className="v" title={r.key}>
                          {r.value === null ? '—' : String(r.value)}
                          {r.label !== null && r.label !== undefined && String(r.label) !== String(r.value) && <small>{String(r.label)}</small>}
                        </span>
                        <span className="n">{r.count === null ? '' : r.count.toLocaleString('vi-VN')}</span>
                        <Select
                          mode="tags"
                          size="small"
                          open={false}
                          tokenSeparators={[',']}
                          aria-label={`Cách gọi của giá trị ${r.key}`}
                          placeholder="gõ rồi Enter"
                          value={aliases[r.key] || []}
                          onChange={(v: string[]) => setAlias(r.key, v)}
                        />
                      </div>
                    ))
                  ) : (
                    <div className="note" style={{ padding: 12 }}>
                      Không có giá trị nào.
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </Body>
    </Drawer>
  );
}
