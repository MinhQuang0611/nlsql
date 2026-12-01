import { Tag, Table, TableColumnsType, Typography, message } from 'antd';
import styled from 'styled-components';
import Link from 'next/link';
import PlusOutlined from '@ant-design/icons/PlusOutlined';
import ToolPage, {
  EmptyState,
  PrimaryButton,
  Sheet,
} from '@/components/layouts/ToolPage';
import { knowledgeTabs } from '@/components/pages/knowledge/tabs';
import { InstructionsSVG } from '@/utils/svgs';
import QuestionOutlined from '@ant-design/icons/QuestionOutlined';
import { MORE_ACTION } from '@/utils/enum';
import { getCompactTime } from '@/utils/time';
import { MoreButton } from '@/components/ActionButton';
import { InstructionDropdown } from '@/components/diagram/CustomDropdown';
import useDrawerAction from '@/hooks/useDrawerAction';
import useModalAction from '@/hooks/useModalAction';
import GlobalLabel from '@/components/pages/knowledge/GlobalLabel';
import InstructionModal from '@/components/modals/InstructionModal';
import InstructionDrawer from '@/components/pages/knowledge/InstructionDrawer';
import { Instruction } from '@/apollo/client/graphql/__types__';
import {
  useInstructionsQuery,
  useCreateInstructionMutation,
  useUpdateInstructionMutation,
  useDeleteInstructionMutation,
} from '@/apollo/client/graphql/instructions.generated';

const { Paragraph, Text } = Typography;

const StyledQuestionsBlock = styled.div`
  margin: -2px -4px;
`;

const StyledTag = styled(Tag)`
  &.ant-tag.ant-tag {
    display: inline-block;
    margin: 2px 4px;
    max-width: 100%;
  }
`;

const StyledInstructionsIcon = styled(InstructionsSVG)`
  width: 20px;
  height: 20px;
`;

export default function ManageInstructions() {
  const instructionModal = useModalAction();
  const instructionDrawer = useDrawerAction();

  const { data, loading } = useInstructionsQuery({
    fetchPolicy: 'cache-and-network',
  });
  const instructions = data?.instructions || [];

  const getBaseOptions = (options) => {
    return {
      onError: (error) => console.error(error),
      refetchQueries: ['Instructions'],
      awaitRefetchQueries: true,
      ...options,
    };
  };

  const [createInstructionMutation, { loading: createInstructionLoading }] =
    useCreateInstructionMutation(
      getBaseOptions({
        onCompleted: () => {
          message.success('Đã thêm hướng dẫn.');
        },
      }),
    );

  const [updateInstructionMutation, { loading: updateInstructionLoading }] =
    useUpdateInstructionMutation(
      getBaseOptions({
        onCompleted: () => {
          message.success('Đã lưu hướng dẫn.');
        },
      }),
    );

  const [deleteInstructionMutation] = useDeleteInstructionMutation(
    getBaseOptions({
      onCompleted: () => {
        message.success('Đã xoá hướng dẫn.');
      },
    }),
  );

  const onMoreClick = async (payload) => {
    const { type, data } = payload;
    if (type === MORE_ACTION.DELETE) {
      await deleteInstructionMutation({
        variables: { where: { id: data.id } },
      });
    } else if (type === MORE_ACTION.EDIT) {
      instructionModal.openModal(data);
    } else if (type === MORE_ACTION.VIEW_INSTRUCTION) {
      instructionDrawer.openDrawer(data);
    }
  };

  const columns: TableColumnsType<Instruction> = [
    {
      title: 'Chi tiết hướng dẫn',
      dataIndex: 'instruction',
      render: (instruction) => (
        <Paragraph title={instruction} ellipsis={{ rows: 3 }}>
          {instruction}
        </Paragraph>
      ),
    },
    {
      title: 'Câu hỏi phù hợp',
      dataIndex: 'questions',
      width: '50%',
      render: (questions, record) => {
        if (record.isDefault) return <GlobalLabel />;

        const displayQuestions = questions.slice(0, 2);
        const moreCount = questions.length - 2;

        return (
          <StyledQuestionsBlock>
            {displayQuestions.map((question) => (
              <div key={question} className="mb-1">
                <StyledTag className="bg-gray-1 border-gray-5 text-truncate">
                  <QuestionOutlined className="geekblue-6" />
                  <Text className="gray-9" title={question}>
                    {question}
                  </Text>
                </StyledTag>
              </div>
            ))}
            {moreCount > 0 && (
              <div className="text-sm gray-7 pl-1">
                +{moreCount} câu hỏi khác
              </div>
            )}
          </StyledQuestionsBlock>
        );
      },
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
        <InstructionDropdown onMoreClick={onMoreClick} data={record}>
          <MoreButton className="gray-8" />
        </InstructionDropdown>
      ),
    },
  ];

  const add = () => instructionModal.openModal();

  return (
    <ToolPage
      icon={<StyledInstructionsIcon />}
      title="Kho kiến thức"
      tabs={knowledgeTabs('instructions', instructions.length)}
      hint="Hướng dẫn viết bằng lời để định hướng AI khi tạo truy vấn"
      actions={
        <PrimaryButton type="button" onClick={add}>
          <PlusOutlined /> Thêm hướng dẫn
        </PrimaryButton>
      }
      note={
        <>
          Mục này thuộc bộ Wren gốc — chatbot hiện tại không đọc. Quy định cho
          chatbot nằm ở <Link href="/business-rules">Quy định nghiệp vụ</Link>{' '}
          (quy định chữ, quy tắc có điều kiện).
        </>
      }
    >
      <Sheet>
        <Table
          dataSource={instructions}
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
                icon={<StyledInstructionsIcon />}
                title="Chưa có hướng dẫn nào"
                text="Hướng dẫn là một đoạn quy tắc bằng lời, áp cho mọi câu hỏi hoặc chỉ cho các câu hỏi bạn chọn."
                action={
                  <PrimaryButton type="button" onClick={add}>
                    <PlusOutlined /> Thêm hướng dẫn đầu tiên
                  </PrimaryButton>
                }
              />
            ),
          }}
        />
      </Sheet>
      <InstructionDrawer
        {...instructionDrawer.state}
        onClose={instructionDrawer.closeDrawer}
      />
      <InstructionModal
        {...instructionModal.state}
        onClose={instructionModal.closeModal}
        loading={createInstructionLoading || updateInstructionLoading}
        onSubmit={async ({ id, data }) => {
          if (id) {
            await updateInstructionMutation({
              variables: { where: { id }, data },
            });
          } else {
            await createInstructionMutation({ variables: { data } });
          }
        }}
      />
    </ToolPage>
  );
}
