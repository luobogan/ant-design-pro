import React, { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, ColorPicker, Divider, InputNumber, Modal, Radio, Select, Space } from 'antd';
import type { AreaStyleConfig, AreaStyleScope } from './UniverExcelGrid';

export interface AreaStyleApplyPayload {
  config: AreaStyleConfig;
  scope: AreaStyleScope;
}

interface AreaStyleModalProps {
  open: boolean;
  isDetailCanvas?: boolean;
  onCancel: () => void;
  onApply: (payload: AreaStyleApplyPayload) => void;
}

const FONT_FAMILIES = [
  { label: '默认', value: '' },
  { label: '微软雅黑', value: 'Microsoft YaHei' },
  { label: '宋体', value: 'SimSun' },
  { label: '黑体', value: 'SimHei' },
  { label: 'Arial', value: 'Arial' },
  { label: 'Times New Roman', value: 'Times New Roman' },
];

const FONT_SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32];

const BORDER_STYLES = [
  { label: '细实线', value: 'thin' },
  { label: '虚线', value: 'dashed' },
  { label: '点线', value: 'dotted' },
  { label: '双线', value: 'double' },
  { label: '中等实线', value: 'medium' },
  { label: '粗实线', value: 'thick' },
];

const sectionTitle: React.CSSProperties = {
  color: '#262626',
  fontWeight: 600,
  marginBottom: 8,
};

const fieldStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  marginBottom: 8,
};

const labelStyle: React.CSSProperties = {
  width: 64,
  flexShrink: 0,
  color: '#595959',
  fontSize: 13,
};

/** 三态勾选：undefined=不变、true=开启、false=关闭 */
const TriCheck: React.FC<{
  label: string;
  value?: boolean;
  onChange: (value?: boolean) => void;
}> = ({ label, value, onChange }) => {
  const next = value === undefined ? true : value === true ? false : undefined;
  return (
    <Checkbox
      checked={value === true}
      indeterminate={value === undefined}
      onChange={() => onChange(next)}
      title="点击在「不变 / 开启 / 关闭」之间切换"
    >
      {label}
    </Checkbox>
  );
};

const AreaStyleModal: React.FC<AreaStyleModalProps> = ({ open, isDetailCanvas, onCancel, onApply }) => {
  const [config, setConfig] = useState<AreaStyleConfig>({});
  const [scope, setScope] = useState<AreaStyleScope>('range');

  useEffect(() => {
    if (!open) return;
    setConfig({});
    setScope('range');
  }, [open]);

  const setValue = <K extends keyof AreaStyleConfig>(key: K, value: AreaStyleConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const setBorder = (patch: NonNullable<AreaStyleConfig['border']>) => {
    setConfig((prev) => ({ ...prev, border: { ...(prev.border || {}), ...patch } }));
  };

  const previewStyle = useMemo<React.CSSProperties>(() => {
    const decorations: string[] = [];
    if (config.underline) decorations.push('underline');
    if (config.strike) decorations.push('line-through');
    const sides: string[] = [];
    const border = config.border;
    if (border?.preset === 'all' || border?.preset === 'outside' || border?.preset === 'none') {
      if (border.preset !== 'none') sides.push('1px solid');
    } else if (border) {
      if (border.top || border.right || border.bottom || border.left) sides.push('1px solid');
    }
    return {
      display: 'flex',
      alignItems: config.verticalAlign === 'middle' ? 'center' : config.verticalAlign === 'bottom' ? 'flex-end' : 'flex-start',
      justifyContent:
        config.horizontalAlign === 'center' ? 'center' : config.horizontalAlign === 'right' ? 'flex-end' : 'flex-start',
      width: config.columnWidth ? `${Math.min(Math.max(config.columnWidth, 40), 360)}px` : '100%',
      minHeight: config.rowHeight ? `${Math.min(Math.max(config.rowHeight, 20), 160)}px` : '72px',
      padding: '8px 12px',
      boxSizing: 'border-box',
      background: config.backgroundColor || undefined,
      color: config.fontColor || undefined,
      fontFamily: config.fontFamily || undefined,
      fontSize: config.fontSize ? `${config.fontSize}px` : undefined,
      fontWeight: config.bold ? 700 : undefined,
      fontStyle: config.italic ? 'italic' : undefined,
      textDecoration: decorations.join(' ') || undefined,
      whiteSpace: config.wrap ? 'normal' : 'nowrap',
      border: sides.length ? `1px solid ${border?.color || '#000000'}` : undefined,
      borderRadius: 2,
      transition: 'all 0.15s',
    };
  }, [config]);

  const scopeOptions: { label: string; value: AreaStyleScope }[] = [
    { label: '当前单元格', value: 'cell' },
    { label: '当前选区', value: 'range' },
    { label: '当前工作表', value: 'sheet' },
    { label: isDetailCanvas ? '当前明细表' : '当前明细表（需在明细表画布中操作）', value: 'detail' },
  ];

  return (
    <Modal
      open={open}
      title="区域样式"
      onCancel={onCancel}
      destroyOnHidden
      width={820}
      footer={[
        <Button key="cancel" onClick={onCancel}>取消</Button>,
        <Button
          key="apply"
          type="primary"
          onClick={() => onApply({ config, scope })}
        >
          应用到表格
        </Button>,
      ]}
    >
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0, maxHeight: 520, overflow: 'auto', paddingRight: 4 }}>
          <div style={sectionTitle}>应用范围</div>
          <Select
            style={{ width: '100%' }}
            size="small"
            value={scope}
            onChange={setScope}
            options={scopeOptions}
          />

          <Divider style={{ margin: '12px 0' }} />
          <div style={sectionTitle}>背景</div>
          <div style={fieldStyle}>
            <span style={labelStyle}>背景色</span>
            <ColorPicker
              size="small"
              allowClear
              value={config.backgroundColor ?? null}
              onChange={(_, hex) => setValue('backgroundColor', hex || null)}
            />
            <Button size="small" type="link" onClick={() => setValue('backgroundColor', null)}>清除背景</Button>
          </div>

          <Divider style={{ margin: '12px 0' }} />
          <div style={sectionTitle}>字体</div>
          <div style={fieldStyle}>
            <span style={labelStyle}>字体族</span>
            <Select
              size="small"
              style={{ flex: 1 }}
              allowClear
              value={config.fontFamily}
              onChange={(value) => setValue('fontFamily', value ?? null)}
              options={FONT_FAMILIES}
            />
          </div>
          <div style={fieldStyle}>
            <span style={labelStyle}>字号</span>
            <InputNumber
              size="small"
              min={6}
              max={72}
              value={config.fontSize}
              onChange={(value) => setValue('fontSize', value == null ? null : Number(value))}
              addonAfter="px"
            />
            <span style={labelStyle}>字色</span>
            <ColorPicker
              size="small"
              allowClear
              value={config.fontColor ?? null}
              onChange={(_, hex) => setValue('fontColor', hex || null)}
            />
          </div>
          <Space size={12} wrap>
            <TriCheck label="粗体" value={config.bold} onChange={(v) => setValue('bold', v)} />
            <TriCheck label="斜体" value={config.italic} onChange={(v) => setValue('italic', v)} />
            <TriCheck label="下划线" value={config.underline} onChange={(v) => setValue('underline', v)} />
            <TriCheck label="删除线" value={config.strike} onChange={(v) => setValue('strike', v)} />
          </Space>

          <Divider style={{ margin: '12px 0' }} />
          <div style={sectionTitle}>对齐</div>
          <div style={fieldStyle}>
            <span style={labelStyle}>水平</span>
            <Select
              size="small"
              style={{ width: 116 }}
              allowClear
              placeholder="不变"
              value={config.horizontalAlign}
              onChange={(value) => setValue('horizontalAlign', value ?? null)}
              options={[
                { label: '左对齐', value: 'left' },
                { label: '居中', value: 'center' },
                { label: '右对齐', value: 'right' },
              ]}
            />
            <span style={labelStyle}>垂直</span>
            <Select
              size="small"
              style={{ width: 116 }}
              allowClear
              placeholder="不变"
              value={config.verticalAlign}
              onChange={(value) => setValue('verticalAlign', value ?? null)}
              options={[
                { label: '顶部', value: 'top' },
                { label: '居中', value: 'middle' },
                { label: '底部', value: 'bottom' },
              ]}
            />
          </div>
          <TriCheck label="自动换行" value={config.wrap} onChange={(v) => setValue('wrap', v)} />

          <Divider style={{ margin: '12px 0' }} />
          <div style={sectionTitle}>边框</div>
          <Radio.Group
            size="small"
            value={config.border?.preset || 'custom'}
            onChange={(e) => setBorder({ preset: e.target.value })}
            options={[
              { label: '不变', value: 'custom' },
              { label: '外框', value: 'outside' },
              { label: '全部', value: 'all' },
              { label: '无', value: 'none' },
            ]}
          />
          {(config.border?.preset === 'all' || config.border?.preset === 'outside') && (
            <div style={{ ...fieldStyle, marginTop: 8, marginLeft: 0 }}>
              <Select
                size="small"
                style={{ width: 120 }}
                value={config.border?.style || 'thin'}
                onChange={(value) => setBorder({ style: value })}
                options={BORDER_STYLES}
              />
              <ColorPicker
                size="small"
                value={config.border?.color || '#000000'}
                onChange={(_, hex) => setBorder({ color: hex || '#000000' })}
              />
            </div>
          )}
          {config.border?.preset === 'none' && (
            <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 6 }}>应用后将清除选区已有边框。</div>
          )}

          <Divider style={{ margin: '12px 0' }} />
          <div style={sectionTitle}>尺寸</div>
          <div style={fieldStyle}>
            <span style={labelStyle}>行高</span>
            <InputNumber
              size="small"
              min={1}
              max={500}
              value={config.rowHeight}
              onChange={(value) => setValue('rowHeight', value == null ? null : Number(value))}
              addonAfter="px"
            />
            <span style={labelStyle}>列宽</span>
            <InputNumber
              size="small"
              min={1}
              max={1000}
              value={config.columnWidth}
              onChange={(value) => setValue('columnWidth', value == null ? null : Number(value))}
              addonAfter="px"
            />
          </div>
        </div>

        <div style={{ width: 260, flexShrink: 0 }}>
          <div style={sectionTitle}>即时预览</div>
          <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: 12, background: '#fafafa' }}>
            <div style={previewStyle}>示例文本</div>
          </div>
          <div style={{ marginTop: 8, color: '#8c8c8c', fontSize: 12, lineHeight: 1.6 }}>
            完整表单效果请在左侧固定预览面板查看；右侧操作完成后会自动刷新一次。
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default AreaStyleModal;
