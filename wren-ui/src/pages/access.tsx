import { useCallback, useEffect, useMemo, useState } from 'react';
import { message } from 'antd';
import SafetyCertificateOutlined from '@ant-design/icons/SafetyCertificateOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import { Shell, TopBar } from '@/components/layouts/AdminShell';
import { api } from '@/components/pages/knowledgeBase/ui';
import { Account, Page } from '@/components/pages/access/ui';
import PeopleTab from '@/components/pages/access/PeopleTab';
import PermissionsTab, {
  Edge,
  SubjectFull,
  TableOpt,
} from '@/components/pages/access/PermissionsTab';
import { groupsOf } from '@/components/pages/access/policy';

// Trang Phân quyền — theo Admin của Metabase: "Người dùng" (Admin › People) và "Quyền dữ liệu" (Admin › Permissions,
// lưới nhóm × chủ đề). Quyền ghi vào access_policy của từng chủ đề (semantic/access.py — như Cube), người dùng ở bảng
// app_user (api/routers/access.py).

const DOMAIN = 'qldt';
type Tab = 'people' | 'data';

export default function AccessPage() {
  const [tab, setTab] = useState<Tab>('people');
  const [users, setUsers] = useState<Account[] | null>(null);
  const [vocab, setVocab] = useState<{
    groups: string[];
    attributes: Record<string, string[]>;
  }>({
    groups: [],
    attributes: {},
  });
  const [subjects, setSubjects] = useState<SubjectFull[]>([]);
  const [tables, setTables] = useState<TableOpt[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);

  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  const loadPeople = useCallback(() => {
    api<Account[]>('/api/v1/access/users')
      .then(setUsers)
      .catch((e) => {
        message.error(e.message);
        setUsers([]);
      });
    api<{ groups: string[]; attributes: Record<string, string[]> }>(
      `/api/v1/access/vocabulary?domain=${DOMAIN}`,
    )
      .then(setVocab)
      .catch(() => undefined);
  }, []);

  const loadSubjects = useCallback(() => {
    api<SubjectFull[]>(`/api/v1/subject-areas?domain=${DOMAIN}`)
      .then(setSubjects)
      .catch(() => setSubjects([]));
  }, []);

  useEffect(() => {
    loadPeople();
    loadSubjects();
    api<TableOpt[]>(`/api/v1/subject-areas/options?domain=${DOMAIN}`)
      .then(setTables)
      .catch(() => setTables([]));
    api<{ edges: Edge[] }>(`/api/v1/dictionary/${DOMAIN}/graph`)
      .then((g) => setEdges(g.edges || []))
      .catch(() => setEdges([]));
  }, [loadPeople, loadSubjects]);

  // nhóm: có trên tài khoản hoặc trong chính sách của chủ đề
  const groups = useMemo(() => {
    const s = new Set<string>(vocab.groups);
    (users || []).forEach((u) => u.groups.forEach((g) => s.add(g)));
    subjects.forEach((x) =>
      (x.access_policy || []).forEach((p) =>
        groupsOf(p).forEach((g) => g !== '*' && s.add(g)),
      ),
    );
    return Array.from(s).sort();
  }, [vocab, users, subjects]);

  return (
    <SimpleLayout>
      <Shell className="kb-admin">
        <TopBar>
          <span className="name">
            <SafetyCertificateOutlined /> Phân quyền
          </span>
          <div className="seg" role="tablist" aria-label="Phân quyền">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'people'}
              onClick={() => setTab('people')}
            >
              Người dùng{' '}
              <span className="n">
                {users?.filter((u) => u.active).length ?? '…'}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'data'}
              onClick={() => setTab('data')}
            >
              Quyền dữ liệu <span className="n">{subjects.length}</span>
            </button>
          </div>
        </TopBar>
        <Page>
          <div className="inner">
            {tab === 'people' ? (
              <PeopleTab
                users={users}
                groups={groups}
                attrKeys={Object.keys(vocab.attributes)}
                reload={loadPeople}
              />
            ) : (
              <PermissionsTab
                subjects={subjects}
                tables={tables}
                edges={edges}
                users={users || []}
                groups={groups}
                attrKeys={Object.keys(vocab.attributes)}
                reload={() => {
                  loadSubjects();
                  loadPeople();
                }}
              />
            )}
          </div>
        </Page>
      </Shell>
    </SimpleLayout>
  );
}
