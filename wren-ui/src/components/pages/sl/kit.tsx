import styled from 'styled-components';
import { T } from '@/components/pages/explore/theme';

// Bộ khung chung cho các tab danh sách–chi tiết của Semantic Layer (Đo lường, Điều kiện lọc…): danh sách bên trái như
// member list của Cube, chi tiết bên phải gồm form + khối định nghĩa dạng YAML (như file model của Cube) + kết quả thử.
export const Split = styled.div`
  display: grid;
  grid-template-columns: 340px minmax(0, 1fr);
  gap: 12px;
  height: 100%;
  min-height: 0;
  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }
`;

export const List = styled.div`
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  overflow: hidden;
  @media (max-width: 1100px) {
    max-height: 420px;
  }
  .top {
    display: grid;
    gap: 10px;
    padding: 12px;
    border-bottom: 1px solid ${T.line};
  }
  .top .row {
    display: flex;
    gap: 8px;
  }
  .chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chips button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: #fff;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    color: ${T.text2};
    cursor: pointer;
  }
  .chips button b {
    font-weight: 600;
    color: ${T.text3};
  }
  .chips button[aria-pressed='true'] {
    color: #174ea6;
    background: #e8f0fe;
    border-color: #aecbfa;
  }
  .chips button[aria-pressed='true'] b {
    color: #174ea6;
  }
  .items {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px;
  }
  .item {
    appearance: none;
    display: grid;
    grid-template-columns: 20px minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px;
    width: 100%;
    border: 0;
    background: none;
    padding: 9px 8px;
    border-radius: 6px;
    font: inherit;
    text-align: left;
    color: ${T.text};
    cursor: pointer;
    transition: background 0.12s ${T.ease};
  }
  .item + .item {
    margin-top: 1px;
  }
  .item:hover {
    background: ${T.hover};
  }
  .item[aria-current='true'] {
    background: #fce8e6;
  }
  .item:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: -2px;
  }
  .item .g {
    padding-top: 1px;
    font-family: ${T.mono};
    font-size: 12px;
    font-weight: 700;
    text-align: center;
  }
  .item .b {
    min-width: 0;
  }
  .item .t {
    display: block;
    font-size: 13.5px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item[aria-current='true'] .t {
    font-weight: 600;
  }
  .item .c {
    display: block;
    margin-top: 1px;
    font-family: ${T.mono};
    font-size: 11.5px;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item .s {
    display: block;
    margin-top: 3px;
    font-size: 12px;
    color: ${T.text2};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item .warn {
    width: 7px;
    height: 7px;
    margin-top: 6px;
    border-radius: 50%;
    background: #f29900;
  }
  .empty {
    padding: 28px 16px;
    text-align: center;
    font-size: 13px;
    color: ${T.text2};
  }
  .foot {
    padding: 8px 12px;
    border-top: 1px solid ${T.line};
    font-size: 12px;
    color: ${T.text3};
  }
`;

export const Detail = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 12px;
  align-content: start;
  min-height: 0;
  overflow-y: auto;
  .side {
    display: grid;
    gap: 12px;
    align-content: start;
  }
  // Màn chưa đủ rộng: ô kết quả + định nghĩa lên trên, xếp ngang; form chiếm trọn bề ngang.
  @media (max-width: 1600px) {
    grid-template-columns: minmax(0, 1fr);
    .side {
      order: -1;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: start;
    }
    // Tab mà phần chính là danh sách / form dài (Quan hệ, Thông tin chung): cột phụ xuống dưới.
    .side.after {
      order: 0;
    }
  }
  @media (max-width: 900px) {
    .side {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`;

export const Card = styled.section`
  background: ${T.panel};
  border: 1px solid ${T.line};
  border-radius: 8px;
  min-width: 0;
  > header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 16px;
    border-bottom: 1px solid ${T.line};
  }
  > header .t {
    flex: 1;
    min-width: 0;
  }
  > header h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  > header code {
    font-family: ${T.mono};
    font-size: 12px;
    color: ${T.text2};
  }
  > header h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .sec {
    padding: 16px;
  }
  .sec + .sec {
    border-top: 1px solid ${T.line};
  }
  .sec > h4 {
    margin: 0 0 12px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: ${T.text3};
  }
  .f {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 6px;
    margin-bottom: 14px;
  }
  .f:last-child {
    margin-bottom: 0;
  }
  .f > span {
    font-size: 13px;
    font-weight: 500;
    color: ${T.text2};
  }
  .f small {
    font-size: 12px;
    color: ${T.text3};
  }
  .f small.err {
    color: #c5221f;
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
    gap: 12px;
  }
  .with {
    display: flex;
    gap: 8px;
  }
  @media (max-width: 760px) {
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`;

/** Khối định nghĩa dạng YAML (như file model của Cube), tô màu khoá / chuỗi. */
export const Code = styled.pre`
  margin: 0;
  padding: 12px 14px;
  font-family: ${T.mono};
  font-size: 12.5px;
  line-height: 1.75;
  color: ${T.text};
  background: #f8f9fa;
  border-radius: 0 0 8px 8px;
  overflow-x: auto;
  white-space: pre;
  .k {
    color: #1967d2;
  }
  .s {
    color: #137333;
    // chuỗi tiếng Việt: font giao diện (có đủ dấu); font code của một số máy vẽ sai chữ như "ố"
    font-family: 'Be Vietnam Pro', system-ui, sans-serif;
    font-size: 12.5px;
  }
  .m {
    color: ${T.text3};
  }
`;

export function yamlLines(lines: [number, string, string | null][]) {
  // [độ thụt, khoá, giá trị] → các dòng có tô màu
  return lines.map(([indent, key, value], i) => (
    <div key={i}>
      {'  '.repeat(indent)}
      {key.startsWith('- ') ? (
        <>
          <span className="m">- </span>
          <span className="k">{key.slice(2)}</span>
        </>
      ) : (
        <span className="k">{key}</span>
      )}
      {value !== null && (
        <>
          <span className="m">: </span>
          <span className="s">{value.normalize('NFC')}</span>
        </>
      )}
    </div>
  ));
}

export const Btn = styled.button<{ $kind?: 'primary' | 'danger' }>`
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid ${(p) => (p.$kind === 'primary' ? T.brand : T.line)};
  border-radius: 999px;
  background: ${(p) => (p.$kind === 'primary' ? T.brand : '#fff')};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: ${(p) => (p.$kind === 'primary' ? '#fff' : p.$kind === 'danger' ? '#c5221f' : T.text)};
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ${T.ease}, transform 0.12s ${T.ease};
  &:hover:not(:disabled) {
    background: ${(p) => (p.$kind === 'primary' ? T.brandHover : p.$kind === 'danger' ? '#fce8e6' : T.hover)};
  }
  &:active:not(:disabled) {
    transform: scale(0.97);
  }
  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  &:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 2px;
  }
  &.sq {
    width: 32px;
    padding: 0;
  }
`;

/** Ô kết quả thử (giá trị hiện tại / số dòng khớp). */
export const Result = styled.div`
  padding: 14px 16px 16px;
  .n {
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    color: ${T.text};
  }
  .of {
    margin-top: 2px;
    font-size: 13px;
    color: ${T.text2};
  }
  .meter {
    margin-top: 12px;
    height: 6px;
    border-radius: 3px;
    background: #eef0f2;
    overflow: hidden;
  }
  .meter b {
    display: block;
    height: 100%;
    background: #1967d2;
  }
  .err {
    display: flex;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    font-size: 13px;
    line-height: 1.5;
    color: #a50e0e;
    background: #fce8e6;
  }
  .warn {
    display: flex;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    font-size: 13px;
    line-height: 1.5;
    color: #7a4b00;
    background: #fef7e0;
  }
  .note {
    margin-top: 10px;
    font-size: 12.5px;
    color: ${T.text2};
  }
`;

export const fold = (t: string) =>
  (t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');
