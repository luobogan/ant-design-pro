import React, { useEffect, useMemo } from 'react';
import { Button, Form, Space, Spin } from 'antd';
import SchemaForm, { buildInitialValues, buildPayload } from '@/components/SchemaForm';
import type { FormField, ProcessSettingGroup } from '@/services/workflow';
import { ADVANCED_SETTINGS_FIELDS } from './settingSchemas';
import { useProcessSettings } from './useProcessSettings';

export interface SettingFormOptionItem {
  value: string;
  label: string;
}

export interface SettingFormProps {
  defId?: string | number;
  group: ProcessSettingGroup;
  fields: FormField[];
  nodes?: Array<{ nodeKey?: string; nodeName?: string }>;
  fieldsSource?: Array<{ fieldName?: string; fieldLabel?: string }>;
  onSaved?: () => void;
}

const ADVANCED_JSON_KEYS = new Set(
  ADVANCED_SETTINGS_FIELDS.filter((f) => f.control === 'textarea' && f.key !== 'extras').map((f) => f.key),
);

/** 通用流程设置表单：加载、渲染、保存、回读统一复用。 */
const SettingForm: React.FC<SettingFormProps> = ({
  defId,
  group,
  fields,
  nodes,
  fieldsSource,
  onSaved,
}) => {
  const [form] = Form.useForm();
  const { values, loading, saving, save } = useProcessSettings(defId, group);

  const dataSources = useMemo(
    () => ({
      nodes: (nodes || []).map((n) => ({ value: String(n.nodeKey || ''), label: n.nodeName || n.nodeKey || '' })),
      fields: (fieldsSource || []).map((f) => ({
        value: String(f.fieldName || ''),
        label: f.fieldLabel || f.fieldName || '',
      })),
    }),
    [nodes, fieldsSource],
  );

  useEffect(() => {
    if (loading) return;
    form.resetFields();
    form.setFieldsValue(buildInitialValues(fields, values || {}));
  }, [fields, values, loading, form]);

  const submit = async () => {
    let payload: Record<string, any>;
    try {
      const raw = await form.validateFields();
      payload = buildPayload(fields, raw, {});
    } catch {
      return;
    }
    // 高级设置里的 JSON 文本框保存前转成对象，后端模型按 Map 解析。
    if (group === 'advanced') {
      ADVANCED_JSON_KEYS.forEach((key) => {
        const v = payload[key];
        if (typeof v === 'string' && v.trim()) {
          try {
            payload[key] = JSON.parse(v);
          } catch {
            // 保留原字符串，由后端校验提示
          }
        }
      });
    }
    const ok = await save(payload);
    if (ok) onSaved?.();
  };

  if (loading) {
    return <div style={{ textAlign: 'center', padding: 32 }}><Spin /></div>;
  }

  return (
    <div>
      <SchemaForm
        fields={fields}
        form={form}
        dataSources={dataSources}
        browserResolvers={{}}
      />
      <div style={{ marginTop: 16, textAlign: 'right' }}>
        <Space>
          <Button onClick={() => form.resetFields()}>重置</Button>
          <Button type="primary" loading={saving} onClick={submit}>保存</Button>
        </Space>
      </div>
    </div>
  );
};

export default SettingForm;
