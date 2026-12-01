import { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { Select } from 'antd';
import { useRouter } from 'next/router';
import BookOutlined from '@ant-design/icons/BookOutlined';
import SimpleLayout from '@/components/layouts/SimpleLayout';
import TextRulesTab from '@/components/pages/knowledgeBase/TextRulesTab';
import ExpertRulesTab from '@/components/pages/knowledgeBase/ExpertRulesTab';
import SubjectAreasTab, {
  SubjectFocus,
} from '@/components/pages/knowledgeBase/SubjectAreasTab';
import FeedbackTab from '@/components/pages/knowledgeBase/FeedbackTab';
import { Shell, TopBar } from '@/components/layouts/AdminShell';

// Quy định nghiệp vụ — cùng khung với Khám phá / Dashboard: thanh trên trắng (tên trang, chọn loại, nguồn dữ liệu), dưới
// là danh sách bên trái sát mép + chi tiết bên phải cuộn riêng trên nền canvas (kiểu trình sửa agent của Looker / Cube).
//  - Quy định chữ: API /api/v1/knowledge (bảng QuyDinhNghiepVu + Qdrant knowledge_collection), node knowledge tìm và
//    dán vào prompt.
//  - Quy tắc có điều kiện: API /api/v1/expert-rules, ngưỡng đi thẳng vào kế hoạch và lint.
//  - Chủ đề: API /api/v1/subject-areas — view của chatbot (bảng, thành phần cho AI, câu mẫu, điều kiện mặc định).
//  - Câu hỏi cần xem: API /api/v1/feedback — câu trả lời bị báo sai / máy gắn cờ; xử lý bằng cách sửa khai báo,
//    hỏi thử lại hoặc lưu phiếu đúng thành câu mẫu của chủ đề.
const DOMAINS = ['qldt', 'tcns'];
const TABS = ['text', 'expert', 'subjects', 'review'] as const;
type TabKey = (typeof TABS)[number];
const TAB_LABEL: Record<TabKey, string> = {
  text: 'Quy định chữ',
  expert: 'Quy tắc có điều kiện',
  subjects: 'Chủ đề',
  review: 'Câu hỏi cần xem',
};
const TAB_HINT: Record<TabKey, string> = {
  text: 'Quy định viết bằng lời — chatbot tìm và đọc khi trả lời',
  expert:
    'Ngưỡng số đã duyệt (học lực, nợ tín chỉ…) — áp thẳng vào câu truy vấn',
  subjects:
    'View của chatbot: bảng, thành phần cho AI, câu mẫu, điều kiện mặc định',
  review:
    'Câu trả lời bị báo sai hoặc máy gắn cờ — sửa khai báo, hỏi thử lại, lưu câu mẫu',
};

const Content = styled.div`
  min-height: 0;
  > section {
    height: 100%;
    min-height: 0;
  }
  > section[hidden] {
    display: none;
  }
`;

export default function BusinessRules() {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('text');
  const [visited, setVisited] = useState<Set<TabKey>>(new Set(['text']));
  const [domain, setDomain] = useState('qldt');
  const [initialQuery, setInitialQuery] = useState<string | undefined>();
  const [counts, setCounts] = useState<{
    text?: number;
    expert?: number;
    subjects?: number;
    review?: number;
  }>({});
  // Câu hỏi cần xem → mở tab Chủ đề ở đúng chủ đề (Hỏi thử lại / lưu câu mẫu)
  const [subjectFocus, setSubjectFocus] = useState<SubjectFocus | null>(null);

  // Popup / danh sách thả xuống vẽ ngoài trang (gắn vào body) — gắn class để cùng màu chữ với trang quản trị.
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);

  // ?tab=expert|subjects mở thẳng tab; ?q=<tiêu đề quy định> từ popup "Vì sao ra kết quả này?" của trang chat.
  useEffect(() => {
    if (!router.isReady) return;
    const t = router.query.tab as TabKey;
    if (TABS.includes(t)) open(t);
    if (typeof router.query.q === 'string') {
      open('text');
      setInitialQuery(router.query.q);
    }
    if (
      typeof router.query.domain === 'string' &&
      DOMAINS.includes(router.query.domain)
    )
      setDomain(router.query.domain);
    // ?subject=<tên mã>&view=access — từ trang Phân quyền mở thẳng tab Quyền truy cập của chủ đề
    if (
      typeof router.query.subject === 'string' &&
      router.query.view === 'access'
    ) {
      open('subjects');
      setSubjectFocus({
        subject: router.query.subject,
        tab: 'access',
        question: '',
        nonce: Date.now(),
      });
    }
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Số đếm của tab chưa mở (tab chỉ dựng khi được mở lần đầu).
  useEffect(() => {
    const count = (url: string) =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => (Array.isArray(d) ? d.length : undefined))
        .catch(() => undefined);
    const open = fetch(`/api/v1/feedback/counts?domain=${domain}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (typeof d?.open === 'number' ? d.open : undefined))
      .catch(() => undefined);
    Promise.all([
      count('/api/v1/knowledge'),
      count(`/api/v1/expert-rules?domain=${domain}`),
      count(`/api/v1/subject-areas?domain=${domain}`),
      open,
    ]).then(([text, expert, subjects, review]) =>
      setCounts((c) => ({ text: c.text ?? text, expert, subjects, review })),
    );
  }, [domain]);

  const onText = useCallback(
    (n: number) => setCounts((c) => ({ ...c, text: n })),
    [],
  );
  const onExpert = useCallback(
    (n: number) => setCounts((c) => ({ ...c, expert: n })),
    [],
  );
  const onSubjects = useCallback(
    (n: number) => setCounts((c) => ({ ...c, subjects: n })),
    [],
  );
  const onReview = useCallback(
    (n: number) => setCounts((c) => ({ ...c, review: n })),
    [],
  );

  function open(t: TabKey) {
    setTab(t);
    setVisited((v) => (v.has(t) ? v : new Set(v).add(t)));
  }

  const changeTab = (key: TabKey) => {
    open(key);
    const query: Record<string, string | string[] | undefined> = {
      ...router.query,
      tab: key,
    };
    delete query.q;
    if (key === 'text') delete query.tab;
    router.replace({ pathname: router.pathname, query }, undefined, {
      shallow: true,
    });
  };

  const openSubject = (f: Omit<SubjectFocus, 'nonce'>) => {
    setSubjectFocus({ ...f, nonce: Date.now() });
    changeTab('subjects');
  };

  const changeDomain = (d: string) => {
    setDomain(d);
    router.replace(
      { pathname: router.pathname, query: { ...router.query, domain: d } },
      undefined,
      { shallow: true },
    );
  };

  return (
    <SimpleLayout>
      <Shell className="kb-admin">
        <TopBar>
          <span className="name">
            <BookOutlined /> Quy định nghiệp vụ
          </span>
          <span className="slash">/</span>
          <div className="seg" role="tablist" aria-label="Loại quy định">
            {TABS.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => changeTab(k)}
              >
                {TAB_LABEL[k]}
                {counts[k] !== undefined && (
                  <span className="n">{counts[k]}</span>
                )}
              </button>
            ))}
          </div>
          <span className="hint">{TAB_HINT[tab]}</span>
          <span className="sp" />
          {tab !== 'text' && (
            <Select
              size="small"
              bordered={false}
              aria-label="Nguồn dữ liệu"
              value={domain}
              options={DOMAINS.map((d) => ({ value: d, label: `Nguồn: ${d}` }))}
              onChange={changeDomain}
              dropdownMatchSelectWidth={false}
            />
          )}
        </TopBar>
        <Content>
          {visited.has('text') && (
            <section hidden={tab !== 'text'} aria-label={TAB_LABEL.text}>
              <TextRulesTab
                domain={domain}
                initialQuery={initialQuery}
                onCount={onText}
              />
            </section>
          )}
          {visited.has('expert') && (
            <section hidden={tab !== 'expert'} aria-label={TAB_LABEL.expert}>
              <ExpertRulesTab
                domain={domain}
                domains={DOMAINS}
                onDomain={changeDomain}
                onCount={onExpert}
              />
            </section>
          )}
          {visited.has('subjects') && (
            <section
              hidden={tab !== 'subjects'}
              aria-label={TAB_LABEL.subjects}
            >
              <SubjectAreasTab
                domain={domain}
                domains={DOMAINS}
                onDomain={changeDomain}
                onCount={onSubjects}
                focus={subjectFocus}
              />
            </section>
          )}
          {visited.has('review') && (
            <section hidden={tab !== 'review'} aria-label={TAB_LABEL.review}>
              <FeedbackTab
                domain={domain}
                onCount={onReview}
                onOpenSubject={openSubject}
              />
            </section>
          )}
        </Content>
      </Shell>
    </SimpleLayout>
  );
}
