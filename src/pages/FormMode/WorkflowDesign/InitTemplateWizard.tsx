import React, { useEffect, useMemo, useState } from 'react';
import { App, Button, Checkbox, Modal, Radio, Space, Steps, Table, Tabs, Tag } from 'antd';
import { fieldDefinitionApi } from '@/services/formmode';

export interface FieldAutoInitAttr {
  show: boolean;
  editable: boolean;
  required: boolean;
  noManual: boolean;
  fullRow: boolean;
}

export interface AutoInitConfig {
  mode: 'simple' | 'advanced';
  columns: number;
  styleId?: number;
  styleName?: string;
  styleColor?: string;
  styleLabelBg?: string;
  styleBorder?: string;
  fieldAttrs: Record<string, FieldAutoInitAttr>;
}

interface InitTemplateWizardProps {
  open: boolean;
  formId?: string;
  formName?: string;
  nodeName?: string;
  onCancel: () => void;
  onFinish: (config: AutoInitConfig) => void;
}

// 对齐泛微 E9 内置系统样式：标签浅色底 + 字段白底 + 细边框
const STYLE_PRESETS = [
  { id: 1, name: '清新蓝绿', columns: 2, color: '#2c5282', labelBg: '#e7f3fc', border: '#90badd', desc: '浅蓝标签，白底字段' },
  { id: 2, name: '极简白', columns: 2, color: '#595959', labelBg: '#ffffff', border: '#d9d9d9', desc: '纯白底，浅灰细边框' },
  { id: 3, name: '极简灰', columns: 2, color: '#8c8c8c', labelBg: '#f8f8f8', border: '#d9d9d9', desc: '浅灰标签，白底字段' },
  { id: 4, name: '现代简约', columns: 2, color: '#2f80ed', labelBg: '#e7f3fc', border: '#90badd', desc: '蓝色细线框' },
  { id: 5, name: '淡雅丁香', columns: 2, color: '#9568c9', labelBg: '#f6eafb', border: '#c3a2d4', desc: '淡紫标签，白底字段' },
  { id: 6, name: '靛青线条', columns: 2, color: '#2c5282', labelBg: '#e7f3fc', border: '#90badd', desc: '靛青细线' },
  { id: 7, name: '暗夜流光', columns: 2, color: '#2d3748', labelBg: '#f8f8f8', border: '#d9d9d9', desc: '中性灰底' },
  { id: 8, name: '淡蓝水晶', columns: 2, color: '#63a4ff', labelBg: '#e7f3fc', border: '#90badd', desc: '淡蓝标签' },
  { id: 9, name: '银光浅灰', columns: 2, color: '#a0aec0', labelBg: '#f8f8f8', border: '#d9d9d9', desc: '银灰细线' },
  { id: 10, name: '公文样式-三栏', columns: 3, color: '#c0392b', labelBg: '#fce9e8', border: '#dba8a8', desc: '三栏公文版式' },
  { id: 11, name: '公文样式-两栏', columns: 2, color: '#c0392b', labelBg: '#fbf7e7', border: '#dcc68f', desc: '两栏公文版式' },
];

const DEFAULT_ATTR: FieldAutoInitAttr = {
  show: true,
  editable: true,
  required: false,
  noManual: false,
  fullRow: false,
};

const fieldKey = (f: any) => String(f.id || f.fieldId || f.fieldName || '');

const InitTemplateWizard: React.FC<InitTemplateWizardProps> = ({
  open,
  formId,
  formName,
  nodeName,
  onCancel,
  onFinish,
}) => {
  const { message } = App.useApp();
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<'simple' | 'advanced'>('advanced');
  const [columns, setColumns] = useState(2);
  const [styleId, setStyleId] = useState(1);
  const [fields, setFields] = useState<any[]>([]);
  const [attrs, setAttrs] = useState<Record<string, FieldAutoInitAttr>>({});

  useEffect(() => {
    if (!open || !formId) {
      setFields([]);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const list: any = await fieldDefinitionApi.getByFormId(String(formId));
        const arr: any[] = Array.isArray(list) ? list : list?.records || [];
        const allowed = arr.filter((f: any) => {
          const deleted = f.isDeleted !== undefined ? f.isDeleted : f.is_deleted;
          return deleted !== 1 && f.status !== -1;
        });
        if (!alive) return;
        setFields(allowed);
        const next: Record<string, FieldAutoInitAttr> = {};
        allowed.forEach((f) => {
          next[fieldKey(f)] = { ...DEFAULT_ATTR };
        });
        setAttrs(next);
      } catch (e) {
        if (alive) {
          setFields([]);
          setAttrs({});
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, formId]);

  // 主表在前、明细表按序号升序排后，和 E9 的字段面板顺序一致
  const orderedFields = useMemo(() => {
    const dtOf = (f: any) => Number(f.detailTable ?? f.detailtable ?? 0);
    return [...fields].sort((a, b) => {
      const da = dtOf(a);
      const db = dtOf(b);
      if (da === db) return Number(a.fieldOrder ?? 0) - Number(b.fieldOrder ?? 0);
      if (da <= 0) return -1;
      if (db <= 0) return 1;
      return da - db;
    });
  }, [fields]);

  const groups = useMemo(() => {
    const map = new Map<string, any[]>();
    orderedFields.forEach((f) => {
      const dt = Number(f.detailTable ?? f.detailtable ?? 0);
      const key = dt > 0 ? `dt${dt}` : 'main';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(f);
    });
    return map;
  }, [orderedFields]);

  const currentStyle = STYLE_PRESETS.find((s) => s.id === styleId) || STYLE_PRESETS[0];
  const effectiveColumns = mode === 'advanced' ? currentStyle.columns : columns;
  const shownCount = fields.filter((f) => attrs[fieldKey(f)]?.show !== false).length;

  const changeAttr = (key: string, patch: Partial<FieldAutoInitAttr>) => {
    setAttrs((prev) => ({
      ...prev,
      [key]: { ...(prev[key] || DEFAULT_ATTR), ...patch },
    }));
  };

  const finish = () => {
    if (!shownCount) {
      message.warning('至少保留一个显示字段');
      return;
    }
    onFinish({
      mode,
      columns: effectiveColumns,
      styleId: mode === 'advanced' ? currentStyle.id : undefined,
      styleName: mode === 'advanced' ? currentStyle.name : undefined,
      styleColor: mode === 'advanced' ? currentStyle.color : undefined,
      styleLabelBg: mode === 'advanced' ? currentStyle.labelBg : undefined,
      styleBorder: mode === 'advanced' ? currentStyle.border : undefined,
      fieldAttrs: attrs,
    });
  };

  const stepContent = () => {
    if (step === 0) {
      return (
        <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)} style={{ width: '100%' }}>
          <Space direction="vertical" style={{ width: '100%' }}>
            <Radio value="simple">
              <b>简易模式</b>
              <div style={{ color: '#888', fontSize: 12 }}>表单按 1/2/3/4 列简单初始化</div>
            </Radio>
            <Radio value="advanced">
              <b>高级模式</b>
              <div style={{ color: '#888', fontSize: 12 }}>选择样式模板，并逐字段设置显示、可编辑、必填、独占一行</div>
            </Radio>
          </Space>
        </Radio.Group>
      );
    }
    if (step === 1) {
      if (mode === 'simple') {
        return (
          <Radio.Group value={columns} onChange={(e) => setColumns(e.target.value)}>
            <Space>
              {[1, 2, 3, 4].map((n) => (
                <Radio.Button key={n} value={n}>{n} 列</Radio.Button>
              ))}
            </Space>
          </Radio.Group>
        );
      }
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
          {STYLE_PRESETS.map((s) => (
            <div
              key={s.id}
              onClick={() => setStyleId(s.id)}
              style={{
                border: `2px solid ${styleId === s.id ? s.color : '#eee'}`,
                borderRadius: 6,
                padding: 12,
                cursor: 'pointer',
                background: styleId === s.id ? '#f7fbff' : '#fff',
              }}
            >
              <div style={{ height: 56, background: s.color, opacity: 0.12, borderRadius: 4, marginBottom: 8 }} />
              <b>{s.name}</b>
              <div style={{ color: '#888', fontSize: 12 }}>{s.desc}</div>
            </div>
          ))}
        </div>
      );
    }
    if (step === 2) {
      const tabItems = Array.from(groups.entries()).map(([key, list]) => ({
        key,
        label: key === 'main' ? `主表 (${list.length})` : `${key.replace('dt', '明细表')} (${list.length})`,
        children: (
          <Table
            size="small"
            rowKey={fieldKey}
            pagination={false}
            dataSource={list}
            columns={[
              { title: '字段名称', dataIndex: 'fieldLabel', key: 'fieldLabel' },
              {
                title: '显示', key: 'show', width: 70,
                render: (_: any, f: any) => <Checkbox checked={attrs[fieldKey(f)]?.show !== false} onChange={(e) => changeAttr(fieldKey(f), { show: e.target.checked })} />,
              },
              {
                title: '可编辑', key: 'editable', width: 80,
                render: (_: any, f: any) => <Checkbox checked={!!attrs[fieldKey(f)]?.editable} onChange={(e) => changeAttr(fieldKey(f), { editable: e.target.checked })} />,
              },
              {
                title: '必须输入', key: 'required', width: 90,
                render: (_: any, f: any) => <Checkbox checked={!!attrs[fieldKey(f)]?.required} onChange={(e) => changeAttr(fieldKey(f), { required: e.target.checked })} />,
              },
              {
                title: '禁止手工编辑', key: 'noManual', width: 120,
                render: (_: any, f: any) => <Checkbox checked={!!attrs[fieldKey(f)]?.noManual} onChange={(e) => changeAttr(fieldKey(f), { noManual: e.target.checked })} />,
              },
              {
                title: '独占一行', key: 'fullRow', width: 100,
                render: (_: any, f: any) => <Checkbox checked={!!attrs[fieldKey(f)]?.fullRow} onChange={(e) => changeAttr(fieldKey(f), { fullRow: e.target.checked })} />,
              },
            ]}
          />
        ),
      }));
      return <Tabs items={tabItems} />;
    }
    return (
      <Space direction="vertical">
        <div>初始化方式：{mode === 'advanced' ? '高级模式' : '简易模式'}</div>
        <div>样式模板：{mode === 'advanced' ? currentStyle.name : `${columns} 列简单布局`}</div>
        <div>显示字段：{shownCount} / {fields.length}</div>
        <div>独占一行：{fields.filter((f) => attrs[fieldKey(f)]?.fullRow).length} 个字段</div>
        <div style={{ color: '#888', fontSize: 12 }}>点“完成”后将按以上配置生成到 Univer 画布，已有字段的布局不会被覆盖。</div>
      </Space>
    );
  };

  return (
    <Modal
      open={open}
      zIndex={1100}
      title={`初始化模板${nodeName ? ` - ${nodeName}` : ''}`}
      width={860}
      onCancel={onCancel}
      footer={
        <Space>
          {step > 0 && <Button onClick={() => setStep(step - 1)}>上一步</Button>}
          {step < 3 ? (
            <Button type="primary" onClick={() => setStep(step + 1)}>下一步</Button>
          ) : (
            <Button type="primary" onClick={finish}>完成</Button>
          )}
          <Button onClick={onCancel}>取消</Button>
        </Space>
      }
    >
      <Steps
        size="small"
        current={step}
        items={[
          { title: '选择初始化模板类型' },
          { title: '选择样式' },
          { title: '设置字段属性' },
          { title: '完成' },
        ]}
        style={{ marginBottom: 16 }}
      />
      <div style={{ minHeight: 320 }}>{stepContent()}</div>
      {formName && <Tag style={{ marginTop: 12 }}>{formName}</Tag>}
    </Modal>
  );
};

export default InitTemplateWizard;
