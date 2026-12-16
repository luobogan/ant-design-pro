import React from 'react';
import { Tabs } from 'antd';

interface FlowOpinionTabsProps {
  activeTab: string;
  onChange: (key: string) => void;
  allCount: number;
  flowTypes: Set<string>;
}

const FlowOpinionTabs: React.FC<FlowOpinionTabsProps> = ({ activeTab, onChange, allCount, flowTypes }) => (
  <Tabs
    size="small"
    activeKey={activeTab}
    onChange={onChange}
    items={[
      { key: 'all', label: `签字意见（${allCount}）` },
      { key: 'atMe', label: '与我相关' },
      ...(flowTypes.has('main') ? [{ key: 'main', label: '主流程' }] : []),
      ...(flowTypes.has('sub') ? [{ key: 'sub', label: '子流程' }] : []),
      ...(flowTypes.has('parallel') ? [{ key: 'parallel', label: '平行流程' }] : []),
    ]}
    style={{ marginBottom: 4 }}
  />
);

export default React.memo(FlowOpinionTabs);
