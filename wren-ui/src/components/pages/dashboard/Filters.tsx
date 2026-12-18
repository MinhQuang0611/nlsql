import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Input, Modal, Select, Tooltip } from 'antd';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import CloseOutlined from '@ant-design/icons/CloseOutlined';
import FilterOutlined from '@ant-design/icons/FilterOutlined';
import { getValues } from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';
import { ExploreView, Fields, api } from '@/components/pages/explore/types';

// Bộ lọc chung của dashboard — như dashboard filter của Looker: chọn một lần (ngành, khoá, trạng thái…), mọi ô có bảng
// đó chạy lại theo. Để trống = không lọc. Giá trị mặc định lưu cùng dashboard; đổi trên trang là đổi tạm.
export interface DashFilter {
  id: string;
  label: string;
  view?: string | null;
  table: string;
  column: string;
  values: string[];
}

const Bar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 16px;
  background: ${T.panel};
  border-bottom: 1px solid ${T.line};
  .lead {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: ${T.text2};
    margin-right: 4px;
  }
  .f {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 6px 0 12px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: ${T.panel};
    transition: border-color 0.12s ${T.ease};
  }
  .f.on {
    border-color: #aecbfa;
    background: #f4f8fe;
  }
  .f .lb {
    font-size: 13px;
    font-weight: 600;
    color: ${T.text};
    white-space: nowrap;
  }
  .f .ant-select {
    min-width: 190px;
    max-width: 340px;
  }
  .f .ant-select-selection-placeholder {
    color: ${T.text3};
  }
  .x {
    appearance: none;
    display: inline-grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 50%;
    background: none;
    color: ${T.text3};
    font-size: 10px;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s ${T.ease};
  }
  .f:hover .x,
  .x:focus-visible {
    opacity: 1;
  }
  .x:hover {
    background: ${T.hover};
    color: ${T.text};
  }
  .add,
  .save {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 12px;
    border: 1px dashed #c4c7c5;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .add:hover {
    border-color: ${T.text3};
    color: ${T.text};
  }
  .save {
    border-style: solid;
    border-color: transparent;
    color: #174ea6;
  }
  .save:hover {
    background: #e8f0fe;
  }
  .sp {
    flex: 1;
  }
  .note {
    font-size: 12px;
    color: ${T.text3};
  }
`;

interface Props {
  domain: string;
  filters: DashFilter[];
  values: Record<string, string[]>;
  subjects: ExploreView[];
  dirty: boolean;
  onValues: (id: string, values: string[]) => void;
  onAdd: (f: DashFilter) => void;
  onRemove: (id: string) => void;
  onSaveDefaults: () => void;
}

export default function Filters({
  domain,
  filters,
  values,
  subjects,
  dirty,
  onValues,
  onAdd,
  onRemove,
  onSaveDefaults,
}: Props) {
  const [opts, setOpts] = useState<
    Record<string, { value: string; label: string }[]>
  >({});
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<string | undefined>();
  const [fields, setFields] = useState<Fields | null>(null);
  const [field, setField] = useState<string | undefined>();
  const [label, setLabel] = useState('');

  const loadOpts = (f: DashFilter) => {
    if (opts[f.id]) return;
    setOpts((o) => ({ ...o, [f.id]: [] }));
    getValues(domain, f.table, f.column, { limit: 200 })
      .then((r) =>
        setOpts((o) => ({
          ...o,
          [f.id]: r.values
            .filter((x) => x.value !== null && x.value !== '')
            .map((x) => ({
              value: String(x.value),
              label: `${x.value}${x.count ? ` · ${x.count.toLocaleString('vi-VN')}` : ''}`,
            })),
        })),
      )
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!view) return setFields(null);
    setFields(null);
    api<Fields>(`/api/v1/dictionary/${domain}/explore/views/${view}/fields`)
      .then(setFields)
      .catch(() => setFields(null));
  }, [view, domain]);

  // Trường lọc được: cột không phải thông tin cá nhân, nhóm theo bảng (đo lường không lọc ở đây).
  const fieldOptions = useMemo(
    () =>
      (fields?.tables || []).map((t) => ({
        label: t.label,
        options: t.columns
          .filter((c) => !c.pii)
          .map((c) => ({
            value: `${t.name}.${c.name}`,
            label: c.label,
            title: `${t.name}.${c.name}`,
          })),
      })),
    [fields],
  );

  const pickField = (v: string) => {
    setField(v);
    const [t, c] = v.split('.');
    const col = fields?.tables
      .find((x) => x.name === t)
      ?.columns.find((x) => x.name === c);
    setLabel(col?.label || c);
  };

  const submit = () => {
    if (!field || !label.trim()) return;
    const [table, column] = field.split('.');
    onAdd({
      id: Math.random().toString(36).slice(2, 10),
      label: label.trim(),
      view: view || null,
      table,
      column,
      values: [],
    });
    setOpen(false);
    setView(undefined);
    setField(undefined);
    setLabel('');
  };

  return (
    <>
      <Bar role="group" aria-label="Bộ lọc của dashboard">
        <span className="lead">
          <FilterOutlined /> Bộ lọc
        </span>
        {filters.map((f) => {
          const v = values[f.id] || [];
          return (
            <div key={f.id} className={`f${v.length ? ' on' : ''}`}>
              <span className="lb">{f.label}</span>
              <Select
                mode="multiple"
                size="small"
                bordered={false}
                allowClear
                showSearch
                maxTagCount={2}
                maxTagTextLength={22}
                placeholder="Tất cả"
                aria-label={`Lọc theo ${f.label}`}
                value={v}
                options={opts[f.id] || []}
                onFocus={() => loadOpts(f)}
                onDropdownVisibleChange={(o) => o && loadOpts(f)}
                onChange={(vals: string[]) => onValues(f.id, vals)}
                dropdownMatchSelectWidth={false}
                notFoundContent={opts[f.id] ? 'Không có giá trị' : 'Đang tải…'}
              />
              <Tooltip title="Bỏ bộ lọc">
                <button
                  type="button"
                  className="x"
                  aria-label={`Bỏ bộ lọc ${f.label}`}
                  onClick={() => onRemove(f.id)}
                >
                  <CloseOutlined />
                </button>
              </Tooltip>
            </div>
          );
        })}
        <button type="button" className="add" onClick={() => setOpen(true)}>
          <PlusOutlined /> Bộ lọc
        </button>
        <span className="sp" />
        {filters.length > 0 && !dirty && (
          <span className="note">Để trống = tất cả</span>
        )}
        {dirty && (
          <button
            type="button"
            className="save"
            onClick={onSaveDefaults}
            title="Mở dashboard là thấy đúng các giá trị này"
          >
            Lưu làm mặc định
          </button>
        )}
      </Bar>
      <Modal
        title="Thêm bộ lọc"
        visible={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        okText="Thêm"
        cancelText="Huỷ"
        okButtonProps={{ disabled: !field || !label.trim() }}
        destroyOnClose
      >
        <label
          style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 }}
        >
          Chủ đề
          <Select
            placeholder="chọn chủ đề có trường cần lọc"
            value={view}
            options={subjects.map((s) => ({ value: s.name, label: s.label }))}
            onChange={(v: string) => {
              setView(v);
              setField(undefined);
            }}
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
          Trường
          <Select
            showSearch
            optionFilterProp="label"
            placeholder={
              view
                ? fields
                  ? 'chọn trường — ví dụ Tên ngành, Năm khoá'
                  : 'đang tải…'
                : 'chọn chủ đề trước'
            }
            disabled={!fields}
            value={field}
            options={fieldOptions}
            onChange={pickField}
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
          Nhãn hiển thị
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="ví dụ: Ngành"
          />
        </label>
        <div style={{ marginTop: 12, fontSize: 12.5, color: T.text2 }}>
          Bộ lọc áp cho mọi ô có bảng của trường này; ô không có bảng đó giữ
          nguyên và ghi rõ là không áp.
        </div>
      </Modal>
    </>
  );
}
