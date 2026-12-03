import React, { useMemo, useState } from 'react';
import { Button, Space, Tag } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import NodeExtraOperateModal from '../NodeExtraOperateModal';
import type { FormFieldBrief } from '../LinkInfoPanel';
import {
  buildExtJson,
  nodeSettings,
  normalizeExtraOperate,
  type ExtraOperateConfig,
} from '../nodeSettings';

export interface SpecialOperateEditorProps {
  label: string;
  value?: ExtraOperateConfig | string | null;
  onChange?: (config: ExtraOperateConfig) => void;
  defId?: string | number;
  formFields?: FormFieldBrief[];
}

const parseConfig = (value: ExtraOperateConfig | string | null | undefined): ExtraOperateConfig => {
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') {
        return normalizeExtraOperate(parsed);
      }
    } catch {
      // 旧版纯脚本文本：包成一条 script 操作，交给完整弹窗继续编辑
    }
    return normalizeExtraOperate({
      items: [{ key: `op_legacy_${Date.now()}`, type: 'script', script: value }],
    });
  }
  return normalizeExtraOperate(value);
};

/** 流程级“特殊附加操作设置”：复用节点前/后附加操作完整弹窗。 */
const SpecialOperateEditor: React.FC<SpecialOperateEditorProps> = ({
  label,
  value,
  onChange,
  defId,
  formFields,
}) => {
  const [open, setOpen] = useState(false);
  const config = useMemo(() => parseConfig(value), [value]);
  const nodeKey = useMemo(
    () => `__wf_special_${label.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')}__`,
    [label],
  );

  const virtualNode = useMemo(
    () => ({
      nodeKey,
      nodeName: label,
      extJson: buildExtJson({ nodeKey, nodeName: label } as any, (settings) => {
        settings.preOperate = config;
      }),
    }),
    [config, label, nodeKey],
  );

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0' }}>
        <Space size={8}>
          <span>{label}</span>
          {config.items.length > 0
            ? <Tag color="success">已配置 {config.items.length} 项</Tag>
            : <Tag>未配置</Tag>}
        </Space>
        <Button size="small" icon={<SettingOutlined />} onClick={() => setOpen(true)}>
          设置
        </Button>
      </div>

      <NodeExtraOperateModal
        open={open}
        defId={defId}
        field="preOperate"
        displayLabel={label}
        node={virtualNode as any}
        formFields={formFields}
        formBound={(formFields || []).length > 0}
        draftMode
        onClose={() => setOpen(false)}
        onSaved={(_nodeKey, extJson) => {
          const saved = nodeSettings({ extJson } as any).preOperate;
          onChange?.(normalizeExtraOperate(saved));
        }}
      />
    </>
  );
};

export default SpecialOperateEditor;
