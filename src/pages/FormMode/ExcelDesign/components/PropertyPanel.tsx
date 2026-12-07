import React from 'react';
import { Card, Form, Input, Select, InputNumber, Switch, Segmented, Empty, Divider, Row, Col, Space, Button, Upload, message } from 'antd';
import { SettingOutlined, DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import FieldMultiSelectModal from '@/components/FormMode/FieldMultiSelectModal';
import { getElementFields } from '../elementSchema';
import {
  FORMULA_TRIGGER_OPTIONS,
  getFormulaDestRefs,
  getFormulaTriggerRefs,
  normalizeFormulaFieldScope,
  parseFormulaFieldRef,
} from '../utils/formulaUtils';
import { uploadFile } from '@/services/file';

/**
 * 属性配置面板组件
 * 配置选中字段或组件的属性
 * 参照迁移文档 §4.3 单元格操作 + §6 数据验证 + §8 样式
 */

const FIELD_TYPE_OPTIONS = [
  { label: '单行文本', value: 'text' },
  { label: '多行文本', value: 'textarea' },
  { label: '数字', value: 'number' },
  { label: '整数', value: 'wholeNumber' },
  { label: '日期', value: 'date' },
  { label: '日期时间', value: 'datetime' },
  { label: '下拉框', value: 'select' },
  { label: '复选框', value: 'checkbox' },
  { label: '单选框', value: 'radio' },
  // 浏览按钮：细类（人力资源 / 多人力资源 / 部门 …）取自后端字段定义，预览页按它显示类型标签
  { label: '浏览按钮', value: 'browser' },
  { label: '附件', value: 'attachment' },
  { label: '富文本', value: 'richtext' },
  { label: '分组框', value: 'group' },
  { label: '自定义', value: 'custom' },
];

interface PropertyPanelProps {
  selectedField: any;
  /** 字段属性 / 禁止手工编辑 变更回调（attr: 0不显示/1只读/2可编辑/3必填） */
  onFieldAttrChange?: (attr: number, onlyShow: boolean) => void;
  /** 表单字段下拉选项（供公式目标字段等 fieldSelect 使用） */
  fieldOptions?: { label: string; value: any; scope?: string }[];
  /** 元素格配置变更回调：传 { [字段名]: 值 } 补丁，写回网格 elementConfig */
  onElementConfigChange?: (patch: Record<string, any>) => void;
  /** 公式格配置变更回调：传 { [字段名]: 值 } 补丁，写回网格 formulaCfg */
  onFormulaConfigChange?: (patch: Record<string, any>) => void;
  /** 打开 既有规范 风格公式编辑弹框 */
  onOpenFormulaDialog?: () => void;
}

const PropertyPanel: React.FC<PropertyPanelProps> = ({
  selectedField,
  onFieldAttrChange,
  // 表单字段下拉选项（公式格「目标字段」用它；漏解构会直接抛 ReferenceError）
  fieldOptions,
  onElementConfigChange,
  onFormulaConfigChange,
  onOpenFormulaDialog,
}) => {
  const [form] = Form.useForm();
  const [options, setOptions] = React.useState<{ label: string; value: string }[]>([]);
  const [destPickerOpen, setDestPickerOpen] = React.useState(false);
  const [triggerPickerOpen, setTriggerPickerOpen] = React.useState(false);

  React.useEffect(() => {
    if (selectedField) {
      form.setFieldsValue(selectedField);
      setOptions(selectedField.options ?? []);
    } else {
      // 无选中字段时 <Form> 尚未挂载（组件提前 return），不可在此时调用 form 方法，
      // 否则会触发「useForm is not connected to any Form element」告警。
      setOptions([]);
    }
  }, [selectedField, form]);

  const handleValuesChange = (changedValues: any, allValues: any) => {
    console.log('属性变更:', changedValues);
    // 字段属性 / 禁止手工编辑 → 回写到网格（对已放置字段立即生效；未放置时为 no-op）
    if (changedValues && ('fieldAttr' in changedValues || 'onlyShow' in changedValues)) {
      onFieldAttrChange?.(Number(allValues.fieldAttr ?? 2), allValues.onlyShow === true);
    }
    // 同步更新到 window.__pendingField（拖拽放置时读取其预设属性）
    (window as any).__pendingField = {
      ...((window as any).__pendingField || {}),
      ...allValues,
      options,
    };
  };

  if (!selectedField) {
    return (
      <Card
        title={
          <span>
            <SettingOutlined style={{ marginRight: 8 }} />
            属性配置
          </span>
        }
        size="small"
        style={{ height: '100%' }}
      >
        <Empty description="请选择一个字段进行配置" />
      </Card>
    );
  }

  // ── 公式格属性面板：与「插入公式」弹框同源配置，选中后可就地改或打开弹框编辑表达式 ──
  if (selectedField?.cellType === 'formula') {
    const cfg: Record<string, any> = selectedField.formulaCfg || {};
    const setVal = (name: string, value: any) => onFormulaConfigChange?.({ [name]: value });
    const fieldOpts = (fieldOptions || []).map((o: any) => ({
      label: String(o?.label || o?.value || ''),
      value: String(o?.value || ''),
      scope: String(o?.scope || ''),
    }));
    const labelByRef = (ref: string): string => {
      const { scope, name } = parseFormulaFieldRef(ref);
      const hit = fieldOpts.find((o) => String(o.value) === (name || ref)
        && (!scope || normalizeFormulaFieldScope(o.scope) === scope))
        || fieldOpts.find((o) => String(o.value) === (name || ref));
      return String(hit?.label || name || ref);
    };
    return (
      <>
      <Card
        title={<span><SettingOutlined style={{ marginRight: 8 }} />公式配置</span>}
        size="small"
        style={{ height: '100%' }}
      >
        <Form layout="vertical" size="small">
          <Form.Item label="公式名称">
            <Input
              value={cfg.name || ''}
              placeholder="例如：合计金额"
              onChange={(e) => setVal('name', e.target.value)}
            />
          </Form.Item>
          <Form.Item label="目标字段（结果写入，可多选）">
            <Button block style={{ textAlign: 'left' }} onClick={() => setDestPickerOpen(true)}>
              {getFormulaDestRefs(cfg).length
                ? getFormulaDestRefs(cfg).map(labelByRef).join('、')
                : '选择字段'}
            </Button>
          </Form.Item>
          <Form.Item label="触发动作">
            <Select
              allowClear
              placeholder="值改变 / 载入时"
              value={cfg.trigger}
              onChange={(v) => setVal('trigger', v)}
              options={FORMULA_TRIGGER_OPTIONS}
            />
          </Form.Item>
          <Form.Item label="触发字段（值改变，可多选；不选则不触发）">
            <Button block style={{ textAlign: 'left' }} onClick={() => setTriggerPickerOpen(true)}>
              {getFormulaTriggerRefs(cfg).length
                ? getFormulaTriggerRefs(cfg).map(labelByRef).join('、')
                : '未选择（不触发）'}
            </Button>
          </Form.Item>
          <Form.Item label="金额大写">
            <Switch checked={!!cfg.chinese} onChange={(v) => setVal('chinese', v)} />
          </Form.Item>
          <Form.Item label="公式内容">
            <Input.TextArea rows={3} readOnly value={selectedField.formula || ''} />
          </Form.Item>
          <Button type="primary" block onClick={() => onOpenFormulaDialog?.()}>
            打开公式编辑器
          </Button>
        </Form>
      </Card>
      <FieldMultiSelectModal
        open={destPickerOpen}
        title="选择目标字段（可多选）"
        options={fieldOpts}
        value={getFormulaDestRefs(cfg)}
        valueMode="ref"
        showScopePrefix={false}
        onCancel={() => setDestPickerOpen(false)}
        onOk={(refs) => {
          const names = refs.map((r) => parseFormulaFieldRef(r).name).filter(Boolean);
          onFormulaConfigChange?.({ destFieldRefs: refs, destField: names[0] || undefined, destFields: names });
          setDestPickerOpen(false);
        }}
      />
      <FieldMultiSelectModal
        open={triggerPickerOpen}
        title="选择触发字段（可多选）"
        options={fieldOpts}
        value={getFormulaTriggerRefs(cfg)}
        valueMode="ref"
        showScopePrefix={false}
        onCancel={() => setTriggerPickerOpen(false)}
        onOk={(refs) => {
          onFormulaConfigChange?.({
            triggerFieldRefs: refs,
            triggerFields: refs.map((r) => parseFormulaFieldRef(r).name).filter(Boolean),
          });
          setTriggerPickerOpen(false);
        }}
      />
      </>
    );
  }

  // ── 元素格属性面板：与插入弹窗同源 schema，实现「插入弹窗能配、选中后也能改」 ──
  if (selectedField?.cellType === 'element') {
    const elementType = selectedField.elementType;
    const cfg: Record<string, any> = selectedField.elementConfig || {};
    const fields = getElementFields(elementType) || [];
    const visibleFields = fields.filter((f) => !f.showIf || f.showIf(cfg));
    const setVal = (name: string, value: any) => onElementConfigChange?.({ [name]: value });

    const renderField = (f: any) => {
      switch (f.type) {
        case 'textarea':
          return (
            <Input.TextArea
              rows={f.rows ?? 4}
              value={cfg[f.name] ?? ''}
              placeholder={f.placeholder}
              onChange={(e) => setVal(f.name, e.target.value)}
            />
          );
        case 'number':
          return <InputNumber style={{ width: '100%' }} value={cfg[f.name]} onChange={(v) => setVal(f.name, v)} />;
        case 'select':
          return (
            <Select
              style={{ width: '100%' }}
              value={cfg[f.name]}
              options={f.options}
              onChange={(v) => setVal(f.name, v)}
            />
          );
        case 'switch':
          return <Switch checked={!!cfg[f.name]} onChange={(v) => setVal(f.name, v)} />;
        case 'multiselect':
          return (
            <Select
              style={{ width: '100%' }}
              mode={f.options && f.options.length ? 'multiple' : 'tags'}
              value={cfg[f.name] || []}
              options={f.options}
              placeholder={f.placeholder}
              onChange={(v) => setVal(f.name, v)}
            />
          );
        case 'upload':
          return (
            <Space orientation="vertical" style={{ width: '100%' }}>
              <Input
                value={cfg[f.name] ?? ''}
                placeholder={f.placeholder || '上传后自动填充；也可直接粘贴 URL（服务未启动时可用）'}
                onChange={(e) => setVal(f.name, e.target.value)}
              />
              <Upload
                beforeUpload={(file) => {
                  const h = message.loading('上传中…', 0);
                  uploadFile(file)
                    .then((r) => {
                      if (r?.url) setVal(f.name, r.url);
                      else message.error('上传失败：未返回地址');
                    })
                    .catch((e) => message.error('上传失败：' + (e?.message || e)))
                    .finally(() => h());
                  return false;
                }}
                showUploadList={false}
                accept="image/*"
              >
                <Button icon={<UploadOutlined />}>上传（双通道）</Button>
              </Upload>
            </Space>
          );
        default:
          return (
            <Input
              value={cfg[f.name] ?? ''}
              placeholder={f.placeholder}
              onChange={(e) => setVal(f.name, e.target.value)}
            />
          );
      }
    };

    return (
      <Card
        title={
          <span>
            <SettingOutlined style={{ marginRight: 8 }} />
            元素属性（{elementType}）
          </span>
        }
        size="small"
        style={{ height: '100%', overflow: 'auto' }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {visibleFields.length === 0 && <Empty description="该元素暂无可配置项" />}
          {visibleFields.map((f) => (
            <div key={f.name}>
              <div style={{ marginBottom: 4, fontSize: 13 }}>{f.label}</div>
              {renderField(f)}
            </div>
          ))}
        </div>
      </Card>
    );
  }

  const fieldType = selectedField.fieldType || selectedField.type;
  const showOptions = fieldType === 'select' || fieldType === 'radio';

  const addOption = () => {
    const newOptions = [...options, { label: '', value: '' }];
    setOptions(newOptions);
  };

  const updateOption = (index: number, key: 'label' | 'value', val: string) => {
    const newOptions = [...options];
    newOptions[index] = { ...newOptions[index], [key]: val };
    setOptions(newOptions);
  };

  const removeOption = (index: number) => {
    setOptions(options.filter((_, i) => i !== index));
  };

  return (
    <Card
      title={
        <span>
          <SettingOutlined style={{ marginRight: 8 }} />
          属性配置
        </span>
      }
      size="small"
      style={{ height: '100%', overflow: 'auto' }}
    >
      <Form
        form={form}
        layout="vertical"
        onValuesChange={handleValuesChange}
        size="small"
      >
        {/* 基本属性 */}
        <Divider titlePlacement="left" plain style={{ fontSize: 12 }}>基本属性</Divider>

        <Form.Item label="字段标签" name="fieldLabel">
          <Input placeholder="请输入字段标签" />
        </Form.Item>

        <Form.Item label="字段名" name="fieldName">
          <Input placeholder="请输入字段名" />
        </Form.Item>

        <Form.Item label="字段类型" name="fieldType">
          <Select options={FIELD_TYPE_OPTIONS} />
        </Form.Item>

        <Form.Item label="字段属性" name="fieldAttr" extra="0不显示 1只读 2可编辑 3必填；「不显示」字段运行时不渲染">
          <Segmented
            options={[
              { label: '不显示', value: 0 },
              { label: '只读', value: 1 },
              { label: '可编辑', value: 2 },
              { label: '必填', value: 3 },
            ]}
          />
        </Form.Item>
        <Form.Item
          label="禁止手工编辑"
          name="onlyShow"
          valuePropName="checked"
          extra="显示但不可手动修改（仅 可编辑/必填 有效）"
        >
          <Switch />
        </Form.Item>

        {/* 显示属性 */}
        <Divider titlePlacement="left" plain style={{ fontSize: 12 }}>显示属性</Divider>

        <Form.Item label="默认值" name="defaultValue">
          <Input placeholder="请输入默认值" />
        </Form.Item>

        <Form.Item label="占位符" name="placeholder">
          <Input placeholder="请输入占位符" />
        </Form.Item>

        <Form.Item label="字段提示" name="tooltip">
          <Input.TextArea rows={2} placeholder="请输入字段提示" />
        </Form.Item>

        <Form.Item label="字段长度" name="length">
          <InputNumber min={1} max={65535} style={{ width: '100%' }} />
        </Form.Item>

        {/* 选项列表（下拉框/单选框/复选框专用） */}
        {showOptions && (
          <>
            <Divider titlePlacement="left" plain style={{ fontSize: 12 }}>
              选项列表
              <a onClick={addOption} style={{ marginLeft: 8, fontSize: 12 }}>
                <PlusOutlined /> 添加
              </a>
            </Divider>
            {options.map((opt, idx) => (
              <Row key={idx} gutter={4} align="middle" style={{ marginBottom: 8 }}>
                <Col span={9}>
                  <Input
                    size="small"
                    placeholder="显示名"
                    value={opt.label}
                    onChange={(e) => updateOption(idx, 'label', e.target.value)}
                  />
                </Col>
                <Col span={9}>
                  <Input
                    size="small"
                    placeholder="值"
                    value={opt.value}
                    onChange={(e) => updateOption(idx, 'value', e.target.value)}
                  />
                </Col>
                <Col span={6}>
                  <DeleteOutlined
                    style={{ color: '#ff4d4f', cursor: 'pointer' }}
                    onClick={() => removeOption(idx)}
                  />
                </Col>
              </Row>
            ))}
          </>
        )}

        {/* 验证规则（参照迁移文档 §6） */}
        <Divider titlePlacement="left" plain style={{ fontSize: 12 }}>
          验证规则（§6 数据验证迁移）
        </Divider>

        <Form.Item label="验证类型" name={['validationRule', 'type']}>
          <Select
            allowClear
            placeholder="选择验证类型"
            options={[
              { label: '无验证', value: '' },
              { label: '列表(List)', value: 'list' },
              { label: '数字(Number)', value: 'number' },
              { label: '整数(WholeNumber)', value: 'wholeNumber' },
              { label: '小数(Decimal)', value: 'decimal' },
              { label: '日期(Date)', value: 'date' },
              { label: '文本长度(TextLength)', value: 'textLength' },
              { label: '自定义公式(Formula)', value: 'custom' },
            ]}
          />
        </Form.Item>

        <Form.Item label="最小值/公式1" name={['validationRule', 'formula1']}>
          <Input placeholder="例如: 0" />
        </Form.Item>

        <Form.Item label="最大值/公式2" name={['validationRule', 'formula2']}>
          <Input placeholder="例如: 100" />
        </Form.Item>

        <Row gutter={8}>
          <Col span={12}>
            <Form.Item label="允许为空" name={['validationRule', 'allowBlank']} valuePropName="checked">
              <Switch defaultChecked />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item label="显示错误" name={['validationRule', 'showErrorMessage']} valuePropName="checked">
              <Switch defaultChecked />
            </Form.Item>
          </Col>
        </Row>

        <Form.Item label="错误标题" name={['validationRule', 'errorTitle']}>
          <Input placeholder="输入无效" />
        </Form.Item>

        <Form.Item label="错误信息" name={['validationRule', 'errorMessage']}>
          <Input placeholder="请输入有效值" />
        </Form.Item>
      </Form>
    </Card>
  );
};

export default PropertyPanel;
