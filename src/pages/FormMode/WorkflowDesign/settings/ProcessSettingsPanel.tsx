import React from 'react';
import { Tabs } from 'antd';
import type { FormField, ProcessSettingGroup } from '@/services/workflow';
import SettingForm, { type SettingFormOptionItem } from './SettingForm';
import { GROUP_LABELS } from './settingSchemas';

export interface ProcessSettingsPanelProps {
  defId?: string | number;
  groups: Array<{ key: ProcessSettingGroup; label?: string; fields: FormField[] }>;
  nodes?: Array<{ nodeKey?: string; nodeName?: string }>;
  fieldsSource?: SettingFormOptionItem[];
  onSaved?: () => void;
}

/** 通用流程设置页签容器：基础/表单/高级设置共用，避免重复加载与保存逻辑。 */
const ProcessSettingsPanel: React.FC<ProcessSettingsPanelProps> = ({
  defId,
  groups,
  nodes,
  fieldsSource,
  onSaved,
}) => (
  <Tabs
    size="small"
    items={groups.map((g) => ({
      key: g.key,
      label: g.label || GROUP_LABELS[g.key],
      children: (
        <SettingForm
          defId={defId}
          group={g.key}
          fields={g.fields}
          nodes={nodes}
          fieldsSource={fieldsSource}
          onSaved={onSaved}
        />
      ),
    }))}
  />
);

export default ProcessSettingsPanel;
