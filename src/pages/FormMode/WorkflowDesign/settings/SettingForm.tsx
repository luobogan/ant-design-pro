import React, { useEffect, useMemo } from 'react';
import { Button, Form, Space, Spin, Switch, Table } from 'antd';
import SchemaForm, { buildInitialValues, buildPayload } from '@/components/SchemaForm';
import type { FormField, ProcessSettingGroup } from '@/services/workflow';
import { ADVANCED_SETTINGS_FIELDS } from './settingSchemas';
import SpecialOperateEditor from './SpecialOperateEditor';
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

interface MatrixRow {
  nodeKey: string;
  nodeName?: string;
  recallBefore?: boolean;
  recallAfter?: boolean;
  forceArchive?: boolean;
}

const normalizeMatrixRows = (
  value: unknown,
  nodes?: Array<{ nodeKey?: string; nodeName?: string }>,
): MatrixRow[] => {
  let raw: any[] = [];
  if (Array.isArray(value)) {
    raw = value;
  } else if (value && typeof value === 'object') {
    raw = Object.entries(value).map(([nodeKey, v]: [string, any]) =>
      v && typeof v === 'object' ? { nodeKey, ...v } : { nodeKey, recallBefore: !!v },
    );
  } else if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      raw = Array.isArray(parsed) ? parsed : [];
    } catch {
      raw = [];
    }
  }
  const byKey = new Map(raw.filter((r) => r?.nodeKey).map((r) => [String(r.nodeKey), r]));
  return (nodes || [])
    .filter((n) => n.nodeKey)
    .map((n) => {
      const key = String(n.nodeKey);
      const found = byKey.get(key) || {};
      return {
        nodeKey: key,
        nodeName: n.nodeName || key,
        recallBefore: !!found.recallBefore,
        recallAfter: !!found.recallAfter,
        forceArchive: !!found.forceArchive,
      };
    });
};

/** 节点操作矩阵：按节点逐行配置三个操作主体开关。 */
const NodeOperationMatrixInput: React.FC<{
  value?: MatrixRow[];
  onChange?: (rows: MatrixRow[]) => void;
  nodes?: Array<{ nodeKey?: string; nodeName?: string }>;
}> = ({ value, onChange, nodes }) => {
  const form = Form.useFormInstance();
  const recallBeforeGlobal = !!Form.useWatch('recallBeforeViewEnabled', form);
  const recallAfterGlobal = !!Form.useWatch('recallAfterViewEnabled', form);
  const forceArchiveGlobal = !!Form.useWatch('forceArchiveEnabled', form);
  const rows = useMemo(() => normalizeMatrixRows(value, nodes), [value, nodes]);

  const updateRow = (nodeKey: string, key: keyof Omit<MatrixRow, 'nodeKey' | 'nodeName'>, checked: boolean) => {
    onChange?.(rows.map((row) => (row.nodeKey === nodeKey ? { ...row, [key]: checked } : row)));
  };

  const columns = [
    {
      title: '操作主体',
      dataIndex: 'nodeName',
      key: 'nodeName',
    },
    {
      title: (
        <Space size={4}>
          查看前收回
          <Form.Item name="recallBeforeViewEnabled" valuePropName="checked" noStyle>
            <Switch size="small" />
          </Form.Item>
        </Space>
      ),
      key: 'recallBefore',
      render: (_: unknown, row: MatrixRow) => (
        <Switch
          size="small"
          checked={!!row.recallBefore}
          disabled={!recallBeforeGlobal}
          onChange={(checked) => updateRow(row.nodeKey, 'recallBefore', checked)}
        />
      ),
    },
    {
      title: (
        <Space size={4}>
          查看后收回
          <Form.Item name="recallAfterViewEnabled" valuePropName="checked" noStyle>
            <Switch size="small" />
          </Form.Item>
        </Space>
      ),
      key: 'recallAfter',
      render: (_: unknown, row: MatrixRow) => (
        <Switch
          size="small"
          checked={!!row.recallAfter}
          disabled={!recallAfterGlobal}
          onChange={(checked) => updateRow(row.nodeKey, 'recallAfter', checked)}
        />
      ),
    },
    {
      title: (
        <Space size={4}>
          强制归档
          <Form.Item name="forceArchiveEnabled" valuePropName="checked" noStyle>
            <Switch size="small" />
          </Form.Item>
        </Space>
      ),
      key: 'forceArchive',
      render: (_: unknown, row: MatrixRow) => (
        <Switch
          size="small"
          checked={!!row.forceArchive}
          disabled={!forceArchiveGlobal}
          onChange={(checked) => updateRow(row.nodeKey, 'forceArchive', checked)}
        />
      ),
    },
  ];

  return (
    <Table
      rowKey="nodeKey"
      size="small"
      pagination={false}
      dataSource={rows}
      columns={columns}
      locale={{ emptyText: '当前流程暂无节点' }}
    />
  );
};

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

  const hasNodeMatrix = fields.some((f) => f.key === 'nodeOperationMatrix');
  const specialOperateFields = fields.filter((f) => ['forceRecallOperate', 'deleteOperate'].includes(f.key));
  const hasSpecialOperates = specialOperateFields.length > 0;
  const normalFields = fields.filter((f) => {
    if (hasNodeMatrix
      && ['nodeOperationMatrix', 'recallBeforeViewEnabled', 'recallAfterViewEnabled', 'forceArchiveEnabled'].includes(f.key)) {
      return false;
    }
    if (hasSpecialOperates && ['forceRecallOperate', 'deleteOperate'].includes(f.key)) {
      return false;
    }
    return true;
  });

  useEffect(() => {
    if (loading) return;
    form.resetFields();
    form.setFieldsValue(buildInitialValues(fields, values || {}));
  }, [fields, values, loading, form]);

  const submit = async () => {
    let payload: Record<string, any>;
    try {
      const raw = await form.validateFields();
      // 多页签共用一个设置组时，先带上整组已有值，避免保存当前页签覆盖其它页签。
      payload = { ...(values || {}), ...buildPayload(fields, raw, {}) };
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
    <Form form={form} name="wfProcessSetting" labelCol={{ span: 5 }} wrapperCol={{ span: 19 }} style={{ paddingTop: 8 }}>
      {hasNodeMatrix ? (
        <Form.Item name="nodeOperationMatrix" label="节点操作矩阵">
          <NodeOperationMatrixInput nodes={nodes} />
        </Form.Item>
      ) : null}
      {hasSpecialOperates ? (
        <div style={{ border: '1px solid var(--th-border, #f0f0f0)', borderRadius: 6, padding: '4px 12px', marginBottom: 16 }}>
          <div style={{ fontWeight: 600, padding: '8px 0 4px' }}>特殊附加操作设置</div>
          {specialOperateFields.map((f) => (
            <Form.Item key={f.key} name={f.key} noStyle>
              <SpecialOperateEditor
                label={f.label || f.key}
                defId={defId}
                formFields={(fieldsSource || []).map((x) => ({
                  scope: 'main',
                  fieldName: String(x.fieldName || ''),
                  fieldLabel: String(x.fieldLabel || x.fieldName || ''),
                }))}
              />
            </Form.Item>
          ))}
        </div>
      ) : null}
      <SchemaForm
        fields={normalFields}
        form={form}
        name="wfProcessSetting"
        dataSources={dataSources}
        browserResolvers={{}}
        embedded
      />
      <Form.Item wrapperCol={{ offset: 5, span: 19 }}>
        <div style={{ textAlign: 'right' }}>
          <Space>
            <Button onClick={() => form.resetFields()}>重置</Button>
            <Button type="primary" loading={saving} onClick={submit}>保存</Button>
          </Space>
        </div>
      </Form.Item>
    </Form>
  );
};

export default SettingForm;
