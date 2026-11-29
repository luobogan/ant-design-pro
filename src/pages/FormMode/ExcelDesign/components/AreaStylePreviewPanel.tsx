import React, { useEffect, useRef, useState } from 'react';
import { Button, Empty, Segmented, Tooltip } from 'antd';
import { LeftOutlined, ReloadOutlined, RightOutlined } from '@ant-design/icons';
import ExcelPreview from './ExcelPreview';

interface AreaStylePreviewPanelProps {
  /** 右侧操作完成后由父组件刷新的快照；切换 PC/手机不会重新取快照 */
  layoutData: any;
  formId?: any;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onRefresh: () => void;
}

const MODE_KEY = 'excelDesignerAreaPreviewMode';

const AreaStylePreviewPanel: React.FC<AreaStylePreviewPanelProps> = ({
  layoutData,
  formId,
  collapsed,
  onCollapsedChange,
  onRefresh,
}) => {
  const [mode, setMode] = useState<'pc' | 'mobile'>(() => {
    try {
      return sessionStorage.getItem(MODE_KEY) === 'mobile' ? 'mobile' : 'pc';
    } catch {
      return 'pc';
    }
  });
  const rootRef = useRef<HTMLDivElement>(null);

  // 面板里的字段 DOM id 与设计画布隔离：ExcelPreview 生成 excelp_*，此处统一加前缀。
  // 只处理本面板容器，MutationObserver 兜住异步渲染；已加前缀的节点不再处理，避免循环。
  useEffect(() => {
    if (collapsed) return undefined;
    const root = rootRef.current;
    if (!root) return undefined;
    const prefixIds = () => {
      root.querySelectorAll('[id^="excelp_"]').forEach((el) => {
        const id = el.getAttribute('id');
        if (id && !id.startsWith('designerPreview__')) {
          el.setAttribute('id', `designerPreview__${id}`);
        }
      });
    };
    prefixIds();
    const observer = new MutationObserver(prefixIds);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['id'] });
    return () => observer.disconnect();
  }, [collapsed, layoutData, mode]);

  if (collapsed) {
    return (
      <div
        style={{
          width: 36,
          minWidth: 36,
          borderLeft: '1px solid #f0f0f0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingTop: 8,
          gap: 8,
          background: '#fafafa',
        }}
      >
        <Tooltip title="展开表单效果预览">
          <Button type="text" icon={<LeftOutlined />} onClick={() => onCollapsedChange(false)} />
        </Tooltip>
        <span style={{ writingMode: 'vertical-rl', color: '#8c8c8c', fontSize: 12 }}>表单效果预览</span>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      style={{
        width: 380,
        minWidth: 380,
        borderLeft: '1px solid #f0f0f0',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: '#fff',
      }}
    >
      <div
        style={{
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 10px',
          borderBottom: '1px solid #f0f0f0',
        }}
      >
        <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>表单效果预览</strong>
        <Segmented
          size="small"
          value={mode}
          onChange={(v) => {
            const next = v as 'pc' | 'mobile';
            setMode(next);
            try { sessionStorage.setItem(MODE_KEY, next); } catch { /* 会话存储不可用时忽略 */ }
          }}
          options={[
            { label: 'PC', value: 'pc' },
            { label: '手机', value: 'mobile' },
          ]}
        />
        <Tooltip title="重新获取当前表单快照">
          <Button size="small" type="text" icon={<ReloadOutlined />} onClick={onRefresh} />
        </Tooltip>
        <Tooltip title="收起预览面板">
          <Button size="small" type="text" icon={<RightOutlined />} onClick={() => onCollapsedChange(true)} />
        </Tooltip>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 8, background: '#f0f2f5' }}>
        {!layoutData ? (
          <Empty description="右侧画布操作完成后显示预览" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <ExcelPreview
            layoutData={layoutData}
            open
            standalone
            hideHeader
            readOnly
            interactive={false}
            forcedViewMode={mode}
            formId={formId}
            title="表单效果预览"
            onClose={() => undefined}
          />
        )}
      </div>
    </div>
  );
};

export default AreaStylePreviewPanel;
