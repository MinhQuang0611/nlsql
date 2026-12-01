import { Path } from '@/utils/enum';
import { ToolTab } from '@/components/layouts/ToolPage';

// Hai tab của Kho kiến thức (dữ liệu gốc của Wren: cặp câu hỏi–SQL, hướng dẫn).
export const knowledgeTabs = (
  active: 'pairs' | 'instructions',
  count?: number,
): ToolTab[] => [
  {
    href: Path.KnowledgeQuestionSQLPairs,
    label: 'Câu hỏi – SQL mẫu',
    active: active === 'pairs',
    count: active === 'pairs' ? count : undefined,
  },
  {
    href: Path.KnowledgeInstructions,
    label: 'Hướng dẫn',
    active: active === 'instructions',
    count: active === 'instructions' ? count : undefined,
  },
];
