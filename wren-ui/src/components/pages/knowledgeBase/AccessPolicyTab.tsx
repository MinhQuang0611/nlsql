import { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Select, message } from 'antd';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import DeleteOutlined from '@ant-design/icons/DeleteOutlined';
import EditOutlined from '@ant-design/icons/EditOutlined';
import CodeOutlined from '@ant-design/icons/CodeOutlined';
import { Btn, Callout, Item, K, SaveBar, Section, api } from './ui';
import {
  GroupChip,
  NO_VALUE,
  OPERATORS,
  Policy,
  PolicyLines,
  RowFilter,
  Segmented,
  attrOf,
  attrValue,
  fieldScope,
  groupLabel,
  groupsOf,
  toYaml,
} from '@/components/pages/access/policy';

// Tab "Quyền truy cập" của một chủ đề — access_policy của view trong Cube (semantic/access.py). Xem: mỗi chính sách đọc
// thành hai dòng Trường / Dòng, kèm YAML đúng khuôn Cube. Sửa: nhóm, trường được thấy (includes / excludes), bộ lọc dòng
// (cột nối được + phép so + giá trị cố định hoặc thuộc tính của người hỏi).

export interface AccessSubject {
  name: string;
  base_tables: string[];
  tables: string[];
  members_effective?: { dimensions: string[]; measures: string[] } | null;
  access_policy?: Policy[];
}

interface TableOpt {
  name: string;
  label: string;
  columns?: { name: string; label: string; pii?: boolean }[];
  metrics: { name: string; label: string }[];
}

interface Edge {
  from_table: string;
  from_column: string;
  to_table: string;
  status: string;
}

interface Props {
  domain: string;
  subject: AccessSubject;
  tables: TableOpt[];
  edges: Edge[];
  onSave: (policies: Policy[]) => Promise<void>;
}

const Yaml = styled.pre`
  margin: 12px 0 0;
  padding: 14px 16px;
  border-radius: 10px;
  background: #0f1720;
  color: #e6edf3;
  font-family: ${K.mono};
  font-size: 12.5px;
  line-height: 1.6;
  overflow-x: auto;
`;

const Card = styled.div`
  border: 1px solid ${K.line};
  border-radius: 10px;
  padding: 14px 16px;
  display: grid;
  gap: 14px;
  & + & {
    margin-top: 12px;
  }
  .top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: end;
  }
  .lab {
    display: block;
    margin-bottom: 6px;
    font-size: 13px;
    font-weight: 500;
    color: ${K.ink2};
  }
  .help {
    margin-top: 6px;
    font-size: 12.5px;
    color: ${K.muted};
  }
  .fl {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) 120px 150px minmax(0, 1.3fr) 28px;
    gap: 8px;
    align-items: center;
  }
  .fl + .fl {
    margin-top: 8px;
  }
  @media (max-width: 900px) {
    .fl {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`;

const ReadHead = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 12px;
`;

type Mode = 'all' | 'except' | 'only';

export default function AccessPolicyTab({
  domain,
  subject,
  tables,
  edges,
  onSave,
}: Props) {
  const saved = subject.access_policy || [];
  const [draft, setDraft] = useState<Policy[] | null>(null);
  const [yaml, setYaml] = useState(false);
  const [saving, setSaving] = useState(false);
  // điều kiện đang nhập giá trị cố định (chưa có giá trị thì không đoán được từ dữ liệu) — khoá "khối:điều kiện"
  const [fixed, setFixed] = useState<Set<string>>(new Set());
  const [vocab, setVocab] = useState<{
    groups: string[];
    attributes: Record<string, string[]>;
  }>({
    groups: [],
    attributes: {},
  });

  useEffect(() => {
    api<{ groups: string[]; attributes: Record<string, string[]> }>(
      `/api/v1/access/vocabulary?domain=${domain}`,
    )
      .then(setVocab)
      .catch(() => undefined);
  }, [domain]);
  useEffect(() => {
    setDraft(null);
    setFixed(new Set());
  }, [subject.name]);

  const byTable = useMemo(
    () => Object.fromEntries(tables.map((t) => [t.name, t])),
    [tables],
  );
  const col = (m: string) => {
    const [t, c] = m.split('.');
    return byTable[t]?.columns?.find((x) => x.name === c);
  };
  const label = (m: string) => {
    const [t] = m.split('.');
    const c = col(m);
    return c
      ? { field: c.label || c.name, table: byTable[t]?.label || t }
      : { field: m };
  };
  const memberLabel = (m: string) =>
    col(m)?.label ||
    tables.flatMap((t) => t.metrics).find((x) => x.name === m)?.label ||
    m;

  // thành phần của chủ đề (để chọn trường được thấy), cột cá nhân trong đó
  const members = useMemo(() => {
    const e = subject.members_effective || { dimensions: [], measures: [] };
    return [...e.dimensions, ...e.measures];
  }, [subject.members_effective]);
  const pii = members.filter((m) => col(m)?.pii);

  // bảng nối được từ các bảng chính theo quan hệ đã duyệt (nhiều → một) — cột để lọc dòng (như field của access_filter
  // Looker: mọi trường của Explore, kể cả view được join). Máy chủ kiểm lại khi lưu.
  const reach = useMemo(() => {
    const out = new Set<string>([...subject.base_tables, ...subject.tables]);
    let grew = true;
    while (grew) {
      grew = false;
      edges.forEach((e) => {
        if (
          e.status === 'approved' &&
          out.has(e.from_table) &&
          !out.has(e.to_table)
        ) {
          out.add(e.to_table);
          grew = true;
        }
      });
    }
    return Array.from(out).filter((t) => byTable[t]);
  }, [subject, edges, byTable]);
  const columnOptions = reach.map((t) => ({
    label: byTable[t].label || t,
    options: (byTable[t].columns || []).map((c) => ({
      value: `${t}.${c.name}`,
      label: `${c.label || c.name}${c.label && c.label !== c.name ? ` · ${c.name}` : ''}`,
    })),
  }));
  const groupOptions = Array.from(new Set(['*', ...vocab.groups])).map((g) => ({
    value: g,
    label: g === '*' ? 'mọi nhóm (*)' : g,
  }));
  const attrKeys = Object.keys(vocab.attributes);

  const update = (i: number, p: Policy) =>
    setDraft((d) => (d ? d.map((x, j) => (j === i ? p : x)) : d));

  const save = async () => {
    if (!draft) return;
    if (draft.some((p) => !groupsOf(p).length))
      return message.error('Chính sách nào cũng phải có nhóm.');
    setSaving(true);
    try {
      await onSave(draft);
      setDraft(null);
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (!draft)
    return (
      <Section aria-labelledby="sa-access">
        <header>
          <h3 id="sa-access">Quyền truy cập</h3>
          <p>
            Như <code>access_policy</code> của view trong Cube: mỗi nhóm thấy
            trường nào, dòng nào. Đã khai thì nhóm không có ở đây không vào được
            chủ đề; bộ lọc do hệ thống tự thêm vào SQL — AI không thấy, không gỡ
            được.
          </p>
        </header>
        {!saved.length ? (
          <Callout $tone="gray">
            Chưa khai quyền — mọi tài khoản đều xem toàn bộ dữ liệu của chủ đề
            này.
          </Callout>
        ) : (
          saved.map((p, i) => (
            <Item key={i}>
              <div className="k">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {groupsOf(p).map((g) => (
                    <GroupChip key={g} $any={g === '*'}>
                      {groupLabel(g)}
                    </GroupChip>
                  ))}
                </div>
              </div>
              <div className="v">
                <PolicyLines
                  p={p}
                  label={label}
                  memberLabel={memberLabel}
                  max={8}
                />
              </div>
            </Item>
          ))
        )}
        <ReadHead>
          <Btn
            type="button"
            onClick={() => setDraft(JSON.parse(JSON.stringify(saved)))}
          >
            <EditOutlined /> {saved.length ? 'Sửa quyền' : 'Khai quyền'}
          </Btn>
          {saved.length > 0 && (
            <Btn
              type="button"
              $kind="quiet"
              onClick={() => setYaml((v) => !v)}
              aria-expanded={yaml}
            >
              <CodeOutlined /> {yaml ? 'Ẩn YAML' : 'Xem dạng YAML của Cube'}
            </Btn>
          )}
        </ReadHead>
        {yaml && <Yaml>{toYaml(saved)}</Yaml>}
      </Section>
    );

  return (
    <>
      <Section aria-labelledby="sa-access-edit">
        <header>
          <h3 id="sa-access-edit">Sửa quyền truy cập</h3>
          <p>
            Mỗi khối là một nhóm. Người thuộc nhiều nhóm thấy hợp các quyền;
            nhóm không có khối nào thì không vào được chủ đề.
          </p>
        </header>
        {draft.map((p, i) => {
          const fs = fieldScope(p);
          const mode: Mode =
            fs.kind === 'except' || fs.kind === 'only' ? fs.kind : 'all';
          const picked =
            fs.kind === 'except' || fs.kind === 'only' ? fs.members : [];
          const flts = p.row_level?.filters || [];
          const setFields = (m: Mode, list: string[]) =>
            update(i, {
              ...p,
              member_level:
                m === 'all'
                  ? { includes: '*' }
                  : m === 'except'
                    ? { includes: '*', excludes: list }
                    : { includes: list },
            });
          const setFilters = (next: RowFilter[]) =>
            update(i, {
              ...p,
              row_level: next.length ? { filters: next } : null,
            });
          return (
            <Card key={i}>
              <div className="top">
                <div>
                  <span className="lab">Nhóm</span>
                  <Select
                    mode="tags"
                    style={{ width: '100%' }}
                    value={groupsOf(p)}
                    placeholder="khoa"
                    options={groupOptions}
                    onChange={(g: string[]) => {
                      const { group, groups, ...rest } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
                      update(
                        i,
                        g.length === 1
                          ? { group: g[0], ...rest }
                          : { groups: g, ...rest },
                      );
                    }}
                  />
                </div>
                <Btn
                  className="sm"
                  $kind="danger"
                  type="button"
                  onClick={() => setDraft(draft.filter((_, j) => j !== i))}
                >
                  <DeleteOutlined /> Bỏ khối
                </Btn>
              </div>

              <div>
                <span className="lab">Trường được thấy</span>
                <Segmented role="group" aria-label="Trường được thấy">
                  {(
                    [
                      ['all', 'Mọi trường'],
                      ['except', 'Mọi trường, trừ…'],
                      ['only', 'Chỉ…'],
                    ] as [Mode, string][]
                  ).map(([v, l]) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={mode === v}
                      onClick={() => setFields(v, v === 'all' ? [] : picked)}
                    >
                      {l}
                    </button>
                  ))}
                </Segmented>
                {mode !== 'all' && (
                  <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
                    <Select
                      mode="multiple"
                      value={picked}
                      placeholder="Chọn trường"
                      onChange={(list: string[]) => setFields(mode, list)}
                      optionFilterProp="label"
                      options={members.map((m) => ({
                        value: m,
                        label: `${memberLabel(m)}${col(m)?.pii ? ' · cá nhân' : ''}`,
                      }))}
                    />
                  </div>
                )}
                {pii.length > 0 && (
                  <div className="help">
                    Chủ đề có {pii.length} trường thông tin cá nhân.{' '}
                    <Btn
                      className="sm"
                      $kind="quiet"
                      type="button"
                      style={{ color: K.brand, padding: 0, height: 'auto' }}
                      onClick={() =>
                        setFields(
                          'except',
                          Array.from(
                            new Set([
                              ...(mode === 'except' ? picked : []),
                              ...pii,
                            ]),
                          ),
                        )
                      }
                    >
                      Ẩn các trường cá nhân
                    </Btn>
                  </div>
                )}
              </div>

              <div>
                <span className="lab">Dòng được thấy</span>
                {!flts.length && (
                  <div className="help" style={{ marginTop: 0 }}>
                    Mọi dòng.
                  </div>
                )}
                {flts.map((f, j) => {
                  const attr =
                    (f.values || []).map(attrOf).find(Boolean) || null;
                  const key = `${i}:${j}`;
                  const byAttr =
                    !fixed.has(key) &&
                    (attr !== null || (f.values || []).length === 0);
                  const setF = (nf: RowFilter) =>
                    setFilters(flts.map((x, k) => (k === j ? nf : x)));
                  return (
                    <div key={j} className="fl">
                      <Select
                        showSearch
                        value={f.member || undefined}
                        placeholder="Cột"
                        optionFilterProp="label"
                        options={columnOptions}
                        onChange={(member: string) => setF({ ...f, member })}
                      />
                      <Select
                        value={f.operator}
                        onChange={(operator: string) =>
                          setF({
                            ...f,
                            operator,
                            values: NO_VALUE.has(operator)
                              ? undefined
                              : f.values || [],
                          })
                        }
                        options={Object.entries(OPERATORS).map(
                          ([value, l]) => ({ value, label: l }),
                        )}
                      />
                      {NO_VALUE.has(f.operator) ? (
                        <span />
                      ) : (
                        <Select
                          value={byAttr ? 'attr' : 'fixed'}
                          onChange={(v: string) => {
                            setFixed((s0) => {
                              const n = new Set(s0);
                              if (v === 'fixed') n.add(key);
                              else n.delete(key);
                              return n;
                            });
                            setF({ ...f, values: [] });
                          }}
                          options={[
                            { value: 'attr', label: 'Theo người hỏi' },
                            { value: 'fixed', label: 'Giá trị cố định' },
                          ]}
                        />
                      )}
                      {NO_VALUE.has(f.operator) ? (
                        <span />
                      ) : byAttr ? (
                        <Select
                          showSearch
                          value={attr || undefined}
                          placeholder="Thuộc tính, vd don_vi"
                          onSearch={(text) =>
                            text && setF({ ...f, values: [attrValue(text)] })
                          }
                          onChange={(k: string) =>
                            setF({ ...f, values: [attrValue(k)] })
                          }
                          filterOption={false}
                          options={Array.from(
                            new Set([...attrKeys, ...(attr ? [attr] : [])]),
                          ).map((k) => ({
                            value: k,
                            label: `${k} của người hỏi`,
                          }))}
                        />
                      ) : (
                        <Select
                          mode="tags"
                          value={(f.values || []).map(String)}
                          placeholder="Giá trị"
                          tokenSeparators={[',']}
                          onChange={(values: string[]) =>
                            setF({ ...f, values })
                          }
                        />
                      )}
                      <Btn
                        className="sm"
                        $kind="quiet"
                        type="button"
                        aria-label="Bỏ điều kiện"
                        onClick={() =>
                          setFilters(flts.filter((_, k) => k !== j))
                        }
                      >
                        <DeleteOutlined />
                      </Btn>
                    </div>
                  );
                })}
                <div style={{ marginTop: 8 }}>
                  <Btn
                    className="sm"
                    type="button"
                    onClick={() =>
                      setFilters([
                        ...flts,
                        { member: '', operator: 'equals', values: [] },
                      ])
                    }
                  >
                    <PlusOutlined /> Thêm điều kiện
                  </Btn>
                </div>
                {flts.length > 1 && (
                  <div className="help">
                    Các điều kiện trong một khối nối bằng VÀ.
                  </div>
                )}
              </div>
            </Card>
          );
        })}
        <div style={{ marginTop: 12 }}>
          <Btn
            type="button"
            onClick={() =>
              setDraft([
                ...draft,
                { group: '', member_level: { includes: '*' } },
              ])
            }
          >
            <PlusOutlined /> Thêm nhóm
          </Btn>
        </div>
        <Yaml>{toYaml(draft)}</Yaml>
      </Section>
      <SaveBar>
        <span className="note">
          Lưu xong, chatbot và Khám phá áp quyền mới trong khoảng 2 phút.
        </span>
        <Btn type="button" onClick={() => setDraft(null)}>
          Huỷ
        </Btn>
        <Btn type="button" $kind="primary" disabled={saving} onClick={save}>
          {saving ? 'Đang lưu…' : 'Lưu quyền'}
        </Btn>
      </SaveBar>
    </>
  );
}
