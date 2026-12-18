import styled from 'styled-components';
import { T } from '@/components/pages/explore/theme';

// Khung chung của các trang quản trị kiểu Khám phá / Dashboard: thanh trên trắng (tên trang, chọn loại, nút) + phần
// thân cao hết màn hình trên nền canvas. Dùng cho Quy định nghiệp vụ, FAQ.
//
//   <Shell className="kb-admin">
//     <TopBar> <span className="name"><Icon/> Tên trang</span> … </TopBar>
//     <div>…thân trang…</div>
//   </Shell>
export const Shell = styled.div`
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  height: calc(100vh - 48px);
  background: ${T.canvas};
  color: ${T.text};
  -webkit-font-smoothing: antialiased;
  @media (max-width: 1100px) {
    height: auto;
    min-height: calc(100vh - 48px);
  }
`;

export const TopBar = styled.header`
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 16px;
  background: ${T.panel};
  border-bottom: 1px solid ${T.line};
  .name {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .name .anticon {
    color: ${T.text2};
  }
  .slash {
    color: ${T.text3};
  }
  /* số đếm cạnh tên trang / trong nút chọn loại */
  .n {
    min-width: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: rgba(32, 33, 36, 0.06);
    font-size: 11.5px;
    font-weight: 600;
    line-height: 18px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .seg {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    border: 1px solid ${T.line};
    border-radius: 999px;
    background: ${T.panel};
    overflow-x: auto;
    max-width: 100%;
    min-width: 0;
  }
  .seg button {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 30px;
    padding: 0 14px;
    border: 0;
    border-radius: 999px;
    background: none;
    font: inherit;
    font-size: 13.5px;
    font-weight: 500;
    color: ${T.text2};
    white-space: nowrap;
    cursor: pointer;
    transition:
      background 0.12s ${T.ease},
      color 0.12s ${T.ease};
  }
  .seg button:hover {
    color: ${T.text};
    background: ${T.hover};
  }
  .seg button[aria-selected='true'] {
    color: #174ea6;
    background: #e8f0fe;
    font-weight: 600;
  }
  .seg button:focus-visible {
    outline: 2px solid ${T.brand};
    outline-offset: 1px;
  }
  .seg button[aria-selected='true'] .n {
    background: #d2e3fc;
  }
  .hint {
    font-size: 12.5px;
    color: ${T.text3};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 1;
  }
  @media (max-width: 1280px) {
    .hint {
      display: none;
    }
    .sp {
      flex: 1;
    }
  }
`;
