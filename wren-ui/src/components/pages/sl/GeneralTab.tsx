import styled from 'styled-components';
import { Input, Select } from 'antd';
import CheckCircleFilled from '@ant-design/icons/CheckCircleFilled';
import { DatasetDict, LAYERS } from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';
import { Card, Code, Detail, yamlLines } from './kit';

// Tab "Thông tin chung": form luôn sửa được như trình sửa trực quan của Cube; cột phụ: độ đầy đủ (danh sách kiểm),
// định nghĩa dạng YAML của Cube (cubes: name / title / sql_table / description) và thông tin bảng trong CSDL.
const MIN_DESCRIPTION = 60; // mô tả ngắn hơn thì LLM khó biết khi nào dùng / không dùng bảng
const GOOD_DESCRIPTION = 200;

const Seg = styled.div`
  display: inline-flex;
  padding: 2px;
  border: 1px solid ${T.line};
  border-radius: 999px;
  button {
    appearance: none;
    height: 30px;
    padding: 0 16px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
  }
  button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
`;

const Meter = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: ${T.text2};
  i {
    flex: 1;
    height: 4px;
    border-radius: 2px;
    background: #eef0f2;
    overflow: hidden;
  }
  i b {
    display: block;
    height: 100%;
    border-radius: 2px;
  }
`;

const Checks = styled.ul`
  list-style: none;
  margin: 0;
  padding: 6px 16px 14px;
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 0;
    font-size: 13px;
    color: ${T.text};
  }
  li + li {
    border-top: 1px solid ${T.lineSoft};
  }
  li.no {
    color: ${T.text2};
  }
  .o {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 1.5px solid #c4c7c5;
    flex-shrink: 0;
  }
  li.yes .anticon {
    color: #137333;
    font-size: 14px;
  }
`;

const Facts = styled.dl`
  margin: 0;
  padding: 10px 16px 14px;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 8px 16px;
  font-size: 13px;
  dt {
    color: ${T.text2};
  }
  dd {
    margin: 0;
    text-align: right;
    color: ${T.text};
    font-variant-numeric: tabular-nums;
  }
`;

interface Props {
  data: DatasetDict;
  onChange: (patch: Partial<DatasetDict>) => void;
}

export default function GeneralTab({ data, onChange }: Props) {
  const descLen = (data.description || '').trim().length;
  const checks = [
    { ok: Boolean(data.display_name?.trim()), text: 'Tên hiển thị' },
    { ok: data.synonyms.length > 0, text: 'Cách người dùng gọi' },
    { ok: Boolean(data.business_group?.trim()), text: 'Nhóm nghiệp vụ' },
    { ok: descLen >= MIN_DESCRIPTION, text: 'Mô tả đủ rõ (từ 60 ký tự)' },
    { ok: Boolean(data.grain?.trim()), text: 'Một dòng là gì' },
    { ok: data.metrics.length > 0, text: 'Có ít nhất một chỉ tiêu' },
  ];
  const done = checks.filter((c) => c.ok).length;
  const meterColor = descLen >= GOOD_DESCRIPTION ? '#137333' : descLen >= MIN_DESCRIPTION ? '#1967d2' : '#f29900';
  const columnOptions = data.columns.map((c) => ({ value: c.column_name, label: `${c.display_name || c.column_name} · ${c.column_name}` }));

  return (
    <Detail>
      <Card aria-label="Thông tin chung">
        <div className="sec">
          <h4>Tên và cách gọi</h4>
          <div className="two">
            <label className="f">
              <span>Tên hiển thị</span>
              <Input placeholder={data.dataset_name} value={data.display_name || ''} onChange={(e) => onChange({ display_name: e.target.value })} />
            </label>
            <label className="f">
              <span>Nhóm nghiệp vụ</span>
              <Input
                placeholder="ví dụ: Đào tạo"
                value={data.business_group || ''}
                onChange={(e) => onChange({ business_group: e.target.value || null })}
              />
            </label>
          </div>
          <label className="f">
            <span>Cách người dùng gọi bảng này</span>
            <Select
              mode="tags"
              open={false}
              tokenSeparators={[',']}
              placeholder="gõ rồi Enter, ví dụ: hồ sơ sinh viên, danh sách sinh viên"
              value={data.synonyms}
              onChange={(v: string[]) => onChange({ synonyms: v })}
            />
          </label>
        </div>
        <div className="sec">
          <h4>Mô tả cho chatbot</h4>
          <label className="f">
            <span>Mô tả</span>
            <Input.TextArea
              autoSize={{ minRows: 4, maxRows: 12 }}
              placeholder="Bảng chứa gì, dùng để trả lời câu hỏi nào, khác bảng gần giống ở đâu, khi nào không nên dùng"
              value={data.description || ''}
              onChange={(e) => onChange({ description: e.target.value })}
            />
            <Meter>
              <i aria-hidden>
                <b style={{ width: `${Math.min(100, (100 * descLen) / GOOD_DESCRIPTION)}%`, background: meterColor }} />
              </i>
              {descLen} ký tự · {descLen >= GOOD_DESCRIPTION ? 'đủ rõ' : descLen >= MIN_DESCRIPTION ? 'tạm được' : 'quá ngắn'}
            </Meter>
          </label>
          <label className="f">
            <span>Một dòng là gì</span>
            <Input
              placeholder="ví dụ: một sinh viên; một lần học một học phần của một sinh viên"
              value={data.grain || ''}
              onChange={(e) => onChange({ grain: e.target.value })}
            />
            <small>Giúp chatbot biết đếm dòng nghĩa là đếm cái gì.</small>
          </label>
        </div>
        <div className="sec">
          <h4>Phân loại</h4>
          <div className="f">
            <span>Loại bảng</span>
            <div>
              <Seg role="group" aria-label="Loại bảng">
                <button type="button" aria-pressed={data.dataset_type !== 'aggregate'} onClick={() => onChange({ dataset_type: 'base' })}>
                  Bảng gốc
                </button>
                <button type="button" aria-pressed={data.dataset_type === 'aggregate'} onClick={() => onChange({ dataset_type: 'aggregate' })}>
                  Bảng tổng hợp
                </button>
              </Seg>
            </div>
            <small>Bảng tổng hợp chỉ dùng chỉ tiêu đã duyệt, không nối sang bảng khác.</small>
          </div>
          <div className="two">
            <label className="f">
              <span>Lớp dữ liệu</span>
              <Select allowClear placeholder="chọn lớp" value={data.layer || undefined} options={LAYERS} onChange={(v) => onChange({ layer: v || null })} />
            </label>
            <label className="f">
              <span>Cột ngày tạo dòng</span>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="không có"
                value={data.create_column || undefined}
                options={columnOptions}
                onChange={(v) => onChange({ create_column: v || null })}
              />
            </label>
          </div>
        </div>
      </Card>

      <div className="side after">
        <Card aria-label="Độ đầy đủ">
          <header>
            <div className="t">
              <h3>Độ đầy đủ</h3>
            </div>
            <span style={{ fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {done}/{checks.length}
            </span>
          </header>
          <div style={{ padding: '12px 16px 0' }}>
            <Meter>
              <i aria-hidden>
                <b style={{ width: `${(100 * done) / checks.length}%`, background: done === checks.length ? '#137333' : '#1967d2' }} />
              </i>
            </Meter>
          </div>
          <Checks>
            {checks.map((c) => (
              <li key={c.text} className={c.ok ? 'yes' : 'no'}>
                {c.ok ? <CheckCircleFilled aria-label="Đã có" /> : <span className="o" aria-label="Chưa có" />}
                {c.text}
              </li>
            ))}
          </Checks>
        </Card>
        <Card aria-label="Định nghĩa">
          <header>
            <div className="t">
              <h3>Định nghĩa</h3>
            </div>
            <span style={{ fontSize: 12, color: T.text3 }}>dạng YAML của Cube</span>
          </header>
          <Code>
            <span className="m">cubes:</span>
            {'\n'}
            {yamlLines([
              [0, '- name', data.dataset_name],
              ...(data.display_name ? ([[1, 'title', `"${data.display_name}"`]] as [number, string, string][]) : []),
              [1, 'sql_table', data.dataset_name],
              ...(data.description
                ? ([[1, 'description', `"${data.description.slice(0, 56)}${data.description.length > 56 ? '…' : ''}"`]] as [number, string, string][])
                : []),
              [1, 'measures', `${data.metrics.length} chỉ tiêu`],
              [1, 'segments', `${data.filters.length} điều kiện`],
            ])}
          </Code>
        </Card>
        <Card aria-label="Bảng trong cơ sở dữ liệu">
          <header>
            <div className="t">
              <h3>Bảng trong cơ sở dữ liệu</h3>
            </div>
          </header>
          <Facts>
            <dt>Tên bảng</dt>
            <dd style={{ fontFamily: T.mono, fontSize: 12.5 }}>{data.dataset_name}</dd>
            <dt>Số dòng</dt>
            <dd>{(data.row_count || 0).toLocaleString('vi-VN')}</dd>
            <dt>Số cột</dt>
            <dd>{data.columns.length}</dd>
            <dt>Lưu lần cuối</dt>
            <dd>{data.saved && data.updated_at ? new Date(data.updated_at + 'Z').toLocaleString('vi-VN') : 'chưa lưu'}</dd>
            {data.updated_by && (
              <>
                <dt>Người sửa</dt>
                <dd>{data.updated_by}</dd>
              </>
            )}
          </Facts>
        </Card>
      </div>
    </Detail>
  );
}
