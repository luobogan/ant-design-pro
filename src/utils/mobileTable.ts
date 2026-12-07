/**
 * 手机端宽表格 → 卡片：给 td 补 data-label（取自表头），供 CSS 在 ≤767px 下
 * 用 td::before 显示「列名：值」。只在手机宽度运行，电脑版 DOM 不受影响。
 */

const LABEL_ATTRIBUTE = 'data-mf-label';

function labelTable(table: HTMLTableElement) {
  const headRows = table.querySelectorAll('thead tr');
  if (!headRows.length) return;
  // 取最后一行表头（antd 可能有多级表头，最后一行是最细的列）
  const headCells = Array.from(headRows[headRows.length - 1].querySelectorAll('th'));
  table.querySelectorAll('tbody tr').forEach((tr) => {
    const cells = Array.from(tr.querySelectorAll(':scope > td'));
    cells.forEach((td, i) => {
      const th = headCells[i];
      if (!th) return;
      const label = (th.textContent || '').replace(/\s+/g, ' ').trim();
      if (label && td.getAttribute(LABEL_ATTRIBUTE) !== label) {
        td.setAttribute(LABEL_ATTRIBUTE, label);
      }
    });
  });
}

function scan() {
  if (typeof window === 'undefined' || window.innerWidth > 1023) return;
  document.querySelectorAll<HTMLTableElement>('.ant-table table').forEach(labelTable);
}

/** 在 App 启动时调用一次；监听 DOM 变化以覆盖异步加载/翻页后的新行。 */
export function setupMobileTableLabels() {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;

  const observer = new MutationObserver(() => {
    // 用 rAF 合并同一帧内的多次变化，避免频繁遍历大表格
    requestAnimationFrame(scan);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  const onResize = () => {
    if (window.innerWidth <= 1023) scan();
  };
  window.addEventListener('resize', onResize);
  scan();
}
