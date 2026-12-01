import { useCallback, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { Spin, Tooltip, message } from 'antd';
import CheckCircleFilled from '@ant-design/icons/CheckCircleFilled';
import CloseCircleFilled from '@ant-design/icons/CloseCircleFilled';
import WarningOutlined from '@ant-design/icons/WarningOutlined';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import ExportOutlined from '@ant-design/icons/ExportOutlined';
import {
  RelationshipItem,
  RelationshipsOut,
  Verification,
  approveRelationship,
  getRelationships,
  revokeRelationship,
  verifyRelationship,
} from '@/components/pages/semanticLayer/api';
import { T } from '@/components/pages/explore/theme';
import { Btn, Card, Code, Detail, yamlLines } from './kit';

// Tab "Quan hệ" (joins của Cube / relationship của Looker): mỗi quan hệ là một hàng kiểu sơ đồ ERD — hai hộp bảng nối
// bằng đường có chân chim ở phía "nhiều" — kèm kết quả kiểm chứng trên dữ liệu thật, trạng thái duyệt và hành động.
// Chỉ quan hệ đã duyệt được dùng để nối bảng. Cột phụ: định nghĩa joins dạng YAML của Cube.
type Group = 'outgoing' | 'suggestion' | 'incoming';

const CARD: Record<string, string> = {
  many_to_one: 'nhiều → một',
  one_to_one: 'một ↔ một',
  one_to_many: 'một → nhiều',
  many_to_many: 'nhiều ↔ nhiều',
};

function failReason(v: Verification | null): string | null {
  if (!v) return 'Chưa kiểm chứng trên dữ liệu — bấm Kiểm tra.';
  if (v.error) return `Lỗi khi kiểm chứng: ${v.error}`;
  if (!v.types_match) return `Kiểu hai đầu không khớp (${v.from_type} và ${v.to_type}).`;
  if (!v.target_unique)
    return `Cột đích không duy nhất (${v.target_rows.toLocaleString('vi-VN')} dòng, ${v.target_distinct.toLocaleString('vi-VN')} giá trị) — nối sẽ nhân dòng.`;
  return null;
}

const STATUS: Record<string, { label: string; fg: string; bg: string }> = {
  approved: { label: 'Đã duyệt', fg: '#137333', bg: '#e6f4ea' },
  candidate: { label: 'Chờ duyệt', fg: '#b06000', bg: '#fef7e0' },
  unverified: { label: 'Chưa kiểm', fg: '#5f6368', bg: '#f1f3f4' },
  revoked: { label: 'Đã thu hồi', fg: '#5f6368', bg: '#f1f3f4' },
};
const SOURCE: Record<string, string> = { database: 'khoá ngoại trong CSDL', dictionary: 'khai ở tab Cột', naming: 'đoán theo tên cột' };

const Box = styled.div`
  display: flex;
  flex-direction: column;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
  min-width: 0;
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 12px;
    border-bottom: 1px solid ${T.line};
  }
  .seg {
    display: inline-flex;
    padding: 2px;
    border: 1px solid ${T.line};
    border-radius: 999px;
  }
  .seg button {
    appearance: none;
    height: 28px;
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
  .seg button b {
    margin-left: 6px;
    font-weight: 600;
    color: ${T.text3};
  }
  .seg button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
  }
  .seg button[aria-pressed='true'] b {
    color: #174ea6;
  }
  .sp {
    flex: 1;
  }
  .hint {
    font-size: 12.5px;
    color: ${T.text2};
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(200px, 240px) auto;
    gap: 16px;
    align-items: center;
    padding: 14px 16px;
  }
  .row + .row {
    border-top: 1px solid ${T.lineSoft};
  }
  .erd {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 96px minmax(0, 1fr);
    align-items: center;
    min-width: 0;
  }
  .tb {
    min-width: 0;
    border: 1px solid #c6cbd1;
    border-radius: 6px;
    background: #fff;
    overflow: hidden;
  }
  .tb.self {
    border-color: ${T.brand};
  }
  .tb .h {
    appearance: none;
    display: block;
    width: 100%;
    border: 0;
    border-bottom: 1px solid #e3e5e8;
    background: #f8f9fa;
    padding: 5px 10px;
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    text-align: left;
    color: ${T.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tb.self .h {
    background: #fce8e6;
    color: #a50e0e;
  }
  .tb button.h {
    cursor: pointer;
  }
  .tb button.h:hover {
    background: #eef0f2;
    text-decoration: underline;
  }
  .tb .c {
    padding: 5px 10px;
    font-family: ${T.mono};
    font-size: 12px;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .link {
    position: relative;
    display: grid;
    place-items: center;
    height: 48px;
  }
  .link svg {
    position: absolute;
    inset: 0;
  }
  .link span {
    position: relative;
    top: -14px;
    font-size: 11px;
    color: ${T.text2};
    background: #fff;
    padding: 0 4px;
    white-space: nowrap;
  }
  .check {
    display: grid;
    gap: 4px;
    font-size: 12.5px;
  }
  .check .ok {
    color: #137333;
    font-weight: 600;
  }
  .check .bad {
    color: #c5221f;
    font-weight: 600;
  }
  .check small {
    color: ${T.text2};
    font-size: 12px;
  }
  .check .pill {
    justify-self: start;
    font-size: 11.5px;
    font-weight: 600;
    border-radius: 999px;
    padding: 1px 9px;
  }
  .check .warn {
    color: #b06000;
  }
  .acts {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
  }
  .empty {
    padding: 32px 16px;
    text-align: center;
    font-size: 13px;
    color: ${T.text2};
  }
  @media (max-width: 1100px) {
    .row {
      grid-template-columns: minmax(0, 1fr);
    }
    .acts {
      justify-content: flex-start;
    }
  }
`;

// Đường nối kiểu ERD: chân chim (nhiều) ở phía bảng nguồn, vạch (một) ở phía bảng đích.
function Link({ cardinality, dashed }: { cardinality: string | null; dashed: boolean }) {
  const many = cardinality !== 'one_to_one';
  return (
    <div className="link">
      <svg width="100%" height="48" viewBox="0 0 96 48" preserveAspectRatio="none" aria-hidden>
        <g stroke="#5f6368" strokeWidth="1.4" fill="none" strokeDasharray={dashed ? '4 3' : undefined}>
          <line x1="0" y1="24" x2="96" y2="24" />
          {many ? (
            <>
              <line x1="10" y1="24" x2="0" y2="17" />
              <line x1="10" y1="24" x2="0" y2="31" />
            </>
          ) : (
            <line x1="6" y1="17" x2="6" y2="31" />
          )}
          <line x1="88" y1="17" x2="88" y2="31" />
        </g>
      </svg>
      <span>{CARD[cardinality || 'many_to_one'] || cardinality}</span>
    </div>
  );
}

interface Props {
  domain: string;
  table: string;
  datasetType: string;
  editorName: string;
  onOpenTable: (t: string) => void;
}

export default function RelationshipsTab({ domain, table, datasetType, editorName, onOpenTable }: Props) {
  const [data, setData] = useState<RelationshipsOut | null>(null);
  const [warnings, setWarnings] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [group, setGroup] = useState<Group | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getRelationships(domain, table));
      // Cảnh báo "đường nối thứ hai" tính sẵn ở API sơ đồ (cùng hàm nối bảng của nhánh B).
      const g = await fetch(`/api/v1/dictionary/${domain}/graph`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const map: Record<number, string> = {};
      (g?.edges || []).forEach((e: { id: number; warning?: string | null }) => e.warning && (map[e.id] = e.warning));
      setWarnings(map);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [domain, table]);

  useEffect(() => {
    load();
    setGroup(null);
  }, [load]);

  const keyOf = (r: RelationshipItem) => `${r.from_table}.${r.from_column}>${r.to_table}.${r.to_column}`;
  const act = async (r: RelationshipItem, action: 'verify' | 'approve' | 'revoke') => {
    setBusy(keyOf(r) + action);
    try {
      if (action === 'verify') {
        const res = await verifyRelationship(domain, r, editorName);
        message[res.verification?.passed ? 'success' : 'warning'](
          res.verification?.passed ? 'Kiểm chứng đạt — có thể duyệt.' : `Không đạt: ${failReason(res.verification)}`,
        );
      } else if (action === 'approve' && r.id) {
        await approveRelationship(domain, r.id, editorName);
        message.success('Đã duyệt quan hệ.');
      } else if (action === 'revoke' && r.id) {
        await revokeRelationship(domain, r.id, editorName);
        message.success('Đã thu hồi quan hệ.');
      }
      await load();
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const counts = { outgoing: data?.outgoing.length || 0, suggestion: data?.suggestions.length || 0, incoming: data?.incoming.length || 0 };
  const active: Group = group || (counts.outgoing ? 'outgoing' : counts.suggestion ? 'suggestion' : 'incoming');
  const rows = !data ? [] : active === 'outgoing' ? data.outgoing : active === 'suggestion' ? data.suggestions : data.incoming;
  const approvedOut = useMemo(() => (data?.outgoing || []).filter((r) => r.status === 'approved'), [data]);

  if (datasetType === 'aggregate')
    return (
      <Card style={{ padding: 20, fontSize: 13.5, color: T.text2 }}>
        Bảng tổng hợp dùng chỉ tiêu đã duyệt, không nối sang bảng khác. Đổi Loại bảng thành Bảng gốc ở tab Thông tin chung nếu cần
        khai quan hệ.
      </Card>
    );

  const tbox = (t: string, c: string) =>
    t === table ? (
      <div className="tb self">
        <div className="h">{t}</div>
        <div className="c">{c}</div>
      </div>
    ) : (
      <div className="tb">
        <button type="button" className="h" onClick={() => onOpenTable(t)} title={`Mở bảng ${t}`}>
          {t}
        </button>
        <div className="c">{c}</div>
      </div>
    );

  return (
    <Detail>
      <Box aria-label="Quan hệ">
        <div className="bar">
          <div className="seg" role="group" aria-label="Nhóm quan hệ">
            {(
              [
                ['outgoing', 'Đi ra'],
                ['suggestion', 'Gợi ý theo tên cột'],
                ['incoming', 'Đi vào'],
              ] as [Group, string][]
            ).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={active === k} onClick={() => setGroup(k)}>
                {label}
                <b>{counts[k]}</b>
              </button>
            ))}
          </div>
          <span className="sp" />
          <span className="hint">
            {active === 'outgoing'
              ? `${table} trỏ tới bảng khác (nhiều → một).`
              : active === 'suggestion'
              ? 'Cột có tên giống khoá của bảng khác — kiểm chứng rồi mới dùng.'
              : `Bảng khác trỏ tới ${table}.`}
          </span>
          <Btn type="button" className="sq" aria-label="Tải lại" title="Tải lại" onClick={load} disabled={loading}>
            <ReloadOutlined spin={loading} />
          </Btn>
        </div>
        {error && <div className="empty" style={{ color: '#a50e0e' }}>{error}</div>}
        {loading && !data ? (
          <div className="empty">
            <Spin size="small" />
          </div>
        ) : !rows.length ? (
          <div className="empty">
            {active === 'outgoing' ? 'Bảng này chưa trỏ tới bảng nào.' : active === 'suggestion' ? 'Không có gợi ý nào.' : 'Chưa bảng nào trỏ tới bảng này.'}
          </div>
        ) : (
          rows.map((r) => {
            const reason = failReason(r.verification);
            const warn = r.id ? warnings[r.id] : null;
            const st = STATUS[r.status] || STATUS.unverified;
            const v = r.verification;
            const k = keyOf(r);
            return (
              <div className="row" key={k}>
                <div className="erd">
                  {tbox(r.from_table, r.from_column)}
                  <Link cardinality={r.cardinality} dashed={r.status !== 'approved'} />
                  {tbox(r.to_table, r.to_column)}
                </div>
                <div className="check">
                  <span className="pill" style={{ color: st.fg, background: st.bg }}>
                    {st.label}
                  </span>
                  {v ? (
                    v.passed ? (
                      <span className="ok">
                        <CheckCircleFilled /> Kiểm chứng đạt
                        {v.orphan_ratio ? <small style={{ fontWeight: 400 }}> · {(100 * v.orphan_ratio).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}% dòng không khớp</small> : null}
                      </span>
                    ) : (
                      <Tooltip title={reason}>
                        <span className="bad">
                          <CloseCircleFilled /> Không đạt
                        </span>
                      </Tooltip>
                    )
                  ) : (
                    <small>Chưa kiểm chứng</small>
                  )}
                  <small>
                    {SOURCE[r.source] || r.source}
                    {r.status === 'approved' && r.approver ? ` · duyệt bởi ${r.approver}` : ''}
                  </small>
                  {warn && r.status !== 'approved' && (
                    <small className="warn">
                      <WarningOutlined /> {warn}
                    </small>
                  )}
                </div>
                <div className="acts">
                  {active === 'incoming' ? (
                    <Btn type="button" onClick={() => onOpenTable(r.from_table)}>
                      <ExportOutlined /> Mở {r.from_table}
                    </Btn>
                  ) : (
                    <>
                      <Btn type="button" disabled={busy === k + 'verify'} onClick={() => act(r, 'verify')}>
                        {busy === k + 'verify' ? 'Đang kiểm…' : active === 'suggestion' ? 'Dùng gợi ý' : 'Kiểm tra'}
                      </Btn>
                      {active !== 'suggestion' && r.status !== 'approved' && (
                        <Tooltip title={reason || warn || 'Chỉ quan hệ đã duyệt mới được dùng để nối bảng.'}>
                          <span>
                            <Btn
                              type="button"
                              $kind={warn ? 'danger' : 'primary'}
                              disabled={!r.id || Boolean(reason) || busy === k + 'approve'}
                              onClick={() => act(r, 'approve')}
                            >
                              {warn ? 'Vẫn duyệt' : 'Duyệt'}
                            </Btn>
                          </span>
                        </Tooltip>
                      )}
                      {r.status === 'approved' && (
                        <Btn type="button" $kind="danger" disabled={busy === k + 'revoke'} onClick={() => act(r, 'revoke')}>
                          Thu hồi
                        </Btn>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </Box>

      <div className="side after">
        <Card aria-label="Định nghĩa">
          <header>
            <div className="t">
              <h3>Định nghĩa</h3>
            </div>
            <span style={{ fontSize: 12, color: T.text3 }}>dạng YAML của Cube</span>
          </header>
          <Code>
            <span className="m">joins:</span>
            {'\n'}
            {approvedOut.length ? (
              approvedOut.map((r) => (
                <div key={keyOf(r)}>
                  {yamlLines([
                    [0, '- name', r.to_table],
                    [1, 'sql', `"{CUBE}.${r.from_column} = {${r.to_table}}.${r.to_column}"`],
                    [1, 'relationship', r.cardinality || 'many_to_one'],
                  ])}
                </div>
              ))
            ) : (
              <span className="m"># chưa có quan hệ đã duyệt</span>
            )}
          </Code>
        </Card>
        <Card aria-label="Cách dùng">
          <header>
            <div className="t">
              <h3>Chatbot nối bảng thế nào</h3>
            </div>
          </header>
          <div style={{ padding: '12px 16px 16px', fontSize: 13, lineHeight: 1.6, color: T.text2 }}>
            Chỉ dùng quan hệ <b style={{ color: T.text }}>đã duyệt</b>, và chỉ đi theo chiều <b style={{ color: T.text }}>nhiều → một</b>
            (từ {table} sang bảng danh mục) để mỗi dòng không bị nhân lên khi đếm. Quan hệ kiểm chứng “không đạt” — kiểu lệch hay cột đích
            trùng giá trị — thì không duyệt được.
          </div>
        </Card>
      </div>
    </Detail>
  );
}
