import { Fragment, ReactNode } from 'react';
import styled from 'styled-components';
import { T } from '@/components/pages/explore/theme';

// Hiện câu trả lời của chatbot: đoạn văn, gạch đầu dòng ("- ", "* ", "• "), danh sách số ("1. "), chữ đậm **…**.
// Dựng thành phần React từ chữ thuần — không chèn HTML (trước đây dùng dangerouslySetInnerHTML).
const Prose = styled.div`
  font-size: 15px;
  line-height: 1.65;
  color: ${T.text};
  overflow-wrap: anywhere;
  p {
    margin: 0;
  }
  p + p,
  p + ul,
  p + ol,
  ul + p,
  ol + p {
    margin-top: 8px;
  }
  ul,
  ol {
    margin: 6px 0 0;
    padding-left: 22px;
  }
  li + li {
    margin-top: 2px;
  }
  li::marker {
    color: ${T.text3};
  }
  strong {
    font-weight: 600;
  }
`;

const inline = (text: string): ReactNode[] =>
  text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      /^\*\*[^*]+\*\*$/.test(part) ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    );

type Block = { kind: 'p' | 'ul' | 'ol'; lines: string[] };

export default function RichText({ text }: { text: string }) {
  const blocks: Block[] = [];
  for (const raw of (text || '').split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*(?:[-*•])\s+(.*)$/);
    const number = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const kind = bullet ? 'ul' : number ? 'ol' : 'p';
    const content = bullet ? bullet[1] : number ? number[1] : line;
    if (!content.trim()) {
      blocks.push({ kind: 'p', lines: [] }); // dòng trống ngắt khối
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last && last.kind === kind && kind !== 'p') last.lines.push(content);
    else if (last && last.kind === 'p' && kind === 'p' && last.lines.length)
      last.lines.push(content);
    else blocks.push({ kind, lines: [content] });
  }
  return (
    <Prose>
      {blocks
        .filter((b) => b.lines.length)
        .map((b, i) =>
          b.kind === 'p' ? (
            <p key={i}>
              {b.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(l)}
                </Fragment>
              ))}
            </p>
          ) : b.kind === 'ul' ? (
            <ul key={i}>
              {b.lines.map((l, j) => (
                <li key={j}>{inline(l)}</li>
              ))}
            </ul>
          ) : (
            <ol key={i}>
              {b.lines.map((l, j) => (
                <li key={j}>{inline(l)}</li>
              ))}
            </ol>
          ),
        )}
    </Prose>
  );
}
