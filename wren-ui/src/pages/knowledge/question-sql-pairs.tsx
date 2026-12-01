import dynamic from 'next/dynamic';
import { message, Table, TableColumnsType, Typography } from 'antd';
import { format } from 'sql-formatter';
import Link from 'next/link';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import ToolPage, {
  EmptyState,
  PrimaryButton,
  Sheet,
} from '@/components/layouts/ToolPage';
import { knowledgeTabs } from '@/components/pages/knowledge/tabs';
import FunctionOutlined from '@ant-design/icons/FunctionOutlined';
import { MORE_ACTION } from '@/utils/enum';
import { getCompactTime } from '@/utils/time';
import useDrawerAction from '@/hooks/useDrawerAction';
import useModalAction from '@/hooks/useModalAction';
import { MoreButton } from '@/components/ActionButton';
import { SQLPairDropdown } from '@/components/diagram/CustomDropdown';
import QuestionSQLPairModal from '@/components/modals/QuestionSQLPairModal';
import SQLPairDrawer from '@/components/pages/knowledge/SQLPairDrawer';
import { SqlPair } from '@/apollo/client/graphql/__types__';
import {
  useSqlPairsQuery,
  useCreateSqlPairMutation,
  useUpdateSqlPairMutation,
  useDeleteSqlPairMutation,
} from '@/apollo/client/graphql/sqlPairs.generated';

const SQLCodeBlock = dynamic(() => import('@/components/code/SQLCodeBlock'), {
  ssr: false,
});

const { Paragraph, Text } = Typography;

export default function ManageQuestionSQLPairs() {
  const questionSqlPairModal = useModalAction();
  const sqlPairDrawer = useDrawerAction();

  const { data, loading } = useSqlPairsQuery({
    fetchPolicy: 'cache-and-network',
  });
  const sqlPairs = data?.sqlPairs || [];

  const getBaseOptions = (options) => {
    return {
      onError: (error) => console.error(error),
      refetchQueries: ['SqlPairs'],
      awaitRefetchQueries: true,
      ...options,
    };
  };

  const [createSqlPairMutation, { loading: createSqlPairLoading }] =
    useCreateSqlPairMutation(
      getBaseOptions({
        onCompleted: () => {
          message.success('Đã thêm cặp câu hỏi – SQL.');
        },
      }),
    );

  const [deleteSqlPairMutation] = useDeleteSqlPairMutation(
    getBaseOptions({
      onCompleted: () => {
        message.success('Đã xoá cặp câu hỏi – SQL.');
      },
    }),
  );

  const [editSqlPairMutation, { loading: editSqlPairLoading }] =
    useUpdateSqlPairMutation(
      getBaseOptions({
        onCompleted: () => {
          message.success('Đã lưu cặp câu hỏi – SQL.');
        },
      }),
    );

  const onMoreClick = async (payload) => {
    const { type, data } = payload;
    if (type === MORE_ACTION.DELETE) {
      await deleteSqlPairMutation({
        variables: { where: { id: data.id } },
      });
    } else if (type === MORE_ACTION.EDIT) {
      questionSqlPairModal.openModal(data);
    } else if (type === MORE_ACTION.VIEW_SQL_PAIR) {
      sqlPairDrawer.openDrawer({ ...data, sql: format(data.sql) });
    }
  };

  const columns: TableColumnsType<SqlPair> = [
    {
      title: 'Câu hỏi',
      dataIndex: 'question',
      width: 300,
      render: (question) => (
        <Paragraph title={question} ellipsis={{ rows: 2 }}>
          {question}
        </Paragraph>
      ),
    },
    {
      title: 'Câu lệnh SQL',
      dataIndex: 'sql',
      width: '60%',
      render: (sql) => (
        <div style={{ width: '100%' }}>
          <SQLCodeBlock code={sql} maxHeight="130" />
        </div>
      ),
    },
    {
      title: 'Thời gian tạo',
      dataIndex: 'createdAt',
      width: 130,
      render: (time) => <Text type="secondary">{getCompactTime(time)}</Text>,
    },
    {
      key: 'action',
      width: 64,
      align: 'center',
      fixed: 'right',
      render: (_, record) => (
        <SQLPairDropdown onMoreClick={onMoreClick} data={record}>
          <MoreButton className="gray-8" />
        </SQLPairDropdown>
      ),
    },
  ];

  const add = () => questionSqlPairModal.openModal();

  return (
    <ToolPage
      icon={<FunctionOutlined />}
      title="Kho kiến thức"
      tabs={knowledgeTabs('pairs', sqlPairs.length)}
      hint="Câu hỏi mẫu kèm SQL đúng — để AI học cách viết truy vấn của trường"
      actions={
        <PrimaryButton type="button" onClick={add}>
          <PlusOutlined /> Thêm cặp câu hỏi – SQL
        </PrimaryButton>
      }
      note={
        <>
          Mục này thuộc bộ Wren gốc — chatbot hiện tại không đọc. Muốn chatbot
          học theo câu mẫu, thêm ở{' '}
          <Link href="/business-rules?tab=subjects">
            Quy định nghiệp vụ › Chủ đề › Câu mẫu
          </Link>
          .
        </>
      }
    >
      <Sheet>
        <Table
          dataSource={sqlPairs}
          loading={loading}
          columns={columns}
          rowKey="id"
          pagination={{
            hideOnSinglePage: true,
            pageSize: 10,
            size: 'small',
          }}
          scroll={{ x: 1080 }}
          locale={{
            emptyText: (
              <EmptyState
                icon={<FunctionOutlined />}
                title="Chưa có cặp câu hỏi – SQL nào"
                text="Mỗi cặp gồm một câu hỏi như người dùng hay hỏi và câu SQL trả lời đúng câu đó."
                action={
                  <PrimaryButton type="button" onClick={add}>
                    <PlusOutlined /> Thêm cặp đầu tiên
                  </PrimaryButton>
                }
              />
            ),
          }}
        />
      </Sheet>
      <SQLPairDrawer
        {...sqlPairDrawer.state}
        onClose={sqlPairDrawer.closeDrawer}
      />
      <QuestionSQLPairModal
        {...questionSqlPairModal.state}
        onClose={questionSqlPairModal.closeModal}
        loading={createSqlPairLoading || editSqlPairLoading}
        onSubmit={async ({ id, data }) => {
          if (id) {
            await editSqlPairMutation({
              variables: { where: { id }, data },
            });
          } else {
            await createSqlPairMutation({ variables: { data } });
          }
        }}
      />
    </ToolPage>
  );
}
