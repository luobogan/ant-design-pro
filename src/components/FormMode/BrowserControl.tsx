import React, { useEffect, useState } from 'react';
import { Cascader, Input, Select, Tag, Tooltip } from 'antd';
import { request } from '@umijs/max';
import { browserApi } from '@/services/formmode';
import { getBrowserTypeLabel, isBrowserTypeMultiple } from './fieldTypes';
import type { FieldVariant } from './fieldTokens';
import { PersonOrgField } from './PersonOrgPicker';
import { BROWSER_TYPE_META } from './personOrg';
import { DictNumberField } from './DictNumberPicker';
import { WfDefinitionField, WfInstanceField } from './WfInstancePicker';
import { OdocDocField } from './OdocDocPicker';

/**
 * 浏览按钮字段统一壳（唯一入口）
 *
 * 收敛三件事，页面层不必再各自实现：
 *  1. **单/多选语义**：按 `isBrowserTypeMultiple(browserType)` 显式传给 PersonOrgField。
 *     ⚠️ PersonOrgPicker 内部是"默认多选"（multiple !== false，属业务要求，不得改动），
 *     所以这里必须显式传值，否则「人力资源 / 部门 / 岗位」等单选类型会被渲染成多选。
 *  2. **类型标签**：蓝色 Tag 显示具体类型（人力资源 / 多人力资源 / 部门 …），
 *     否则预览里就是一个"什么都看不出来"的空控件。
 *  3. **未支持类型降级**：BROWSER_TYPE_META 未登记的类型（资产/文档/流程等）退化为
 *     带类型提示的输入框，而不是直接不渲染。
 *
 * 新增浏览按钮类型只需改 `personOrg.ts` 的 BROWSER_TYPE_META 与
 * `fieldTypes.ts` 的 BROWSER_TYPE_LABEL_MAP，本组件自动支持。
 */
export interface BrowserControlProps {
  /** 浏览按钮类型（既有规范 35+ 编号空间） */
  browserType?: number;
  /** 值：id 逗号串（既有规范 数据格式） */
  value?: any;
  onChange?: (value: any) => void;
  disabled?: boolean;
  /** 只读（设计态预览用：只展示效果，不改数据） */
  readOnly?: boolean;
  placeholder?: string;
  /** 是否显示右侧类型 Tag（默认显示） */
  showTypeTag?: boolean;
  /**
   * 外观变体：desktop=antd 桌面弹窗｜mobile=antd-mobile 底部弹层｜auto=按视口自动。
   * 透传给 PersonOrgField → PersonOrgPicker，让选人/选组织弹窗也按端切换。
   */
  variant?: FieldVariant;
  style?: React.CSSProperties;
}

export const BrowserControl: React.FC<BrowserControlProps> = ({
  browserType,
  value,
  onChange,
  disabled,
  readOnly,
  placeholder,
  showTypeTag = true,
  variant = 'desktop',
  style,
}) => {
  const meta = browserType != null ? BROWSER_TYPE_META[browserType] : undefined;
  const typeLabel =
    meta?.label || getBrowserTypeLabel(browserType) || '浏览按钮';

  // 项目/城市 → 本地 mode_browser 数据源
  const genericDataCategory =
    meta?.category === 'project' || meta?.category === 'city' || meta?.category === 'custom';
  const [genericOptions, setGenericOptions] = useState<{ label: string; value: string }[]>([]);
  const [genericLoading, setGenericLoading] = useState(false);
  useEffect(() => {
    if (!genericDataCategory || browserType == null) return;
    let alive = true;
    setGenericLoading(true);
    browserApi.queryData(Number(browserType))
      .then((rows: any[]) => {
        if (!alive) return;
        setGenericOptions((rows || []).map((row) => ({
          label: String(row.name ?? row.cityname ?? row.id ?? ''),
          value: String(row.id),
        })));
      })
      .catch(() => { if (alive) setGenericOptions([]); })
      .finally(() => { if (alive) setGenericLoading(false); });
    return () => { alive = false; };
  }, [genericDataCategory, browserType]);

  // 省市区联动（106）→ 全量行政区划树（保证跨层级检索能搜到区/县）
  const regionCategory = meta?.category === 'regionCascade';
  const [regionOptions, setRegionOptions] = useState<any[]>([]);
  useEffect(() => {
    if (!regionCategory) return;
    const loadRegionTree = async () => {
      const rows: any[] = [];
      let current = 1;
      while (true) {
        const response = await request<{
          code: number;
          success: boolean;
          data?: { records?: any[]; total?: number };
        }>('/api/blade-system/region/list', {
          method: 'GET',
          params: { current, size: 500 },
        });
        const batch = response?.data?.records || [];
        rows.push(...batch);
        if (!batch.length || rows.length >= (response?.data?.total || 0)) break;
        current += 1;
      }
      const nodeMap = new Map<string, any>();
      rows.forEach((row) => {
        const code = String(row.code ?? '');
        // 00=中华人民共和国，仅作为数据根节点，不作为可选项
        if (code === '00') return;
        nodeMap.set(code, { value: code, label: String(row.name ?? code), children: [] });
      });
      const roots: any[] = [];
      rows.forEach((row) => {
        const code = String(row.code ?? '');
        const parentCode = String(row.parentCode ?? '');
        const node = nodeMap.get(code);
        const parent = nodeMap.get(parentCode);
        if (node && parent && parent !== node) parent.children.push(node);
        else if (node) roots.push(node);
      });
      const sortTree = (nodes: any[]) => {
        nodes.sort((a, b) => String(a.value).localeCompare(String(b.value)));
        nodes.forEach((node) => sortTree(node.children || []));
      };
      sortTree(roots);
      setRegionOptions(roots);
    };
    loadRegionTree();
  }, [regionCategory]);

  // 省市区联动（106）
  if (regionCategory) {
    const path = value === null || value === undefined || value === ''
      ? undefined
      : String(value).split(',').filter(Boolean);
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', minWidth: 0, ...style }}>
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <Cascader
            options={regionOptions}
            changeOnSelect
            allowClear
            showSearch
            value={path}
            onChange={(next) => onChange?.(next.join(','))}
            disabled={disabled || readOnly}
            placeholder={placeholder || `请选择${typeLabel}`}
            style={{ width: '100%' }}
          />
        </div>
        {showTypeTag && (
          <Tag
            color="blue"
            title={`字段类型：${typeLabel}`}
            style={{ margin: 0, flexShrink: 0, fontSize: 11, lineHeight: '16px' }}
          >
            {typeLabel}
          </Tag>
        )}
      </div>
    );
  }

  // 流程定义（33/34）→ 流程定义选择器（数据源 listDefinitions，发布流程）
  if (meta?.category === 'wfDef') {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          width: '100%',
          minWidth: 0,
          ...style,
        }}
      >
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <WfDefinitionField
            multiple={isBrowserTypeMultiple(browserType)}
            value={value}
            onChange={(v: any) => onChange?.(v)}
            disabled={disabled}
            readOnly={readOnly}
            placeholder={placeholder || `请选择${typeLabel}`}
          />
        </div>
        {showTypeTag && (
          <Tag
            color="blue"
            title={`字段类型：${typeLabel}`}
            style={{ margin: 0, flexShrink: 0, fontSize: 11, lineHeight: '16px' }}
          >
            {typeLabel}
          </Tag>
        )}
      </div>
    );
  }

  // 相关流程（30/31/32）→ 流程实例选择器（数据源 GET /instance/picker，全部可见实例）
  if (meta?.category === 'wf') {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          width: '100%',
          minWidth: 0,
          ...style,
        }}
      >
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <WfInstanceField
            // 单选/多选按类型语义显式传入（31 多流程 = 多选）
            multiple={isBrowserTypeMultiple(browserType)}
            value={value}
            onChange={(v: any) => onChange?.(v)}
            disabled={disabled}
            readOnly={readOnly}
            placeholder={placeholder || `请选择${typeLabel}`}
          />
        </div>
        {showTypeTag && (
          <Tag
            color="blue"
            title={`字段类型：${typeLabel}`}
            style={{ margin: 0, flexShrink: 0, fontSize: 11, lineHeight: '16px' }}
          >
            {typeLabel}
          </Tag>
        )}
      </div>
    );
  }

  // 相关文档（24/26）→ 公文文档选择器（数据源 GET /odoc/doc/picker）
  if (meta?.category === 'doc') {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          width: '100%',
          minWidth: 0,
          ...style,
        }}
      >
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <OdocDocField
            // 单选/多选按类型语义显式传入（26 多文档 = 多选）
            multiple={isBrowserTypeMultiple(browserType)}
            value={value}
            onChange={(v: any) => onChange?.(v)}
            disabled={disabled}
            readOnly={readOnly}
            placeholder={placeholder || `请选择${typeLabel}`}
          />
        </div>
        {showTypeTag && (
          <Tag
            color="blue"
            title={`字段类型：${typeLabel}`}
            style={{ margin: 0, flexShrink: 0, fontSize: 11, lineHeight: '16px' }}
          >
            {typeLabel}
          </Tag>
        )}
      </div>
    );
  }

  // 项目/城市 → 从 mode_browser 对应数据源加载候选值
  if (genericDataCategory) {
    return (
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 4,
          width: '100%', minWidth: 0, ...style,
        }}
      >
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <Select
            value={value === null || value === undefined || value === '' ? undefined : String(value)}
            onChange={(v) => onChange?.(v)}
            options={genericOptions}
            loading={genericLoading}
            showSearch
            optionFilterProp="label"
            disabled={disabled || readOnly}
            placeholder={placeholder || `请选择${typeLabel}`}
            style={{ width: '100%' }}
            allowClear
          />
        </div>
        {showTypeTag && (
          <Tag
            color="blue"
            title={`字段类型：${typeLabel}`}
            style={{ margin: 0, flexShrink: 0, fontSize: 11, lineHeight: '16px' }}
          >
            {typeLabel}
          </Tag>
        )}
      </div>
    );
  }

  // 未接入数据的类型 → 带类型提示的输入框（降级，保证字段始终可见可交互）
  // 注：附件(57) 语义是「上传」而非「选已有」，由 htmlType=5 的附件上传字段承担，
  //     该浏览按钮类型暂不接入选择器，先降级，避免误落到组织选择器
  if (!meta || meta.category === 'file') {
    return (
      <Tooltip title={`浏览按钮类型 ${browserType ?? '-'}（${typeLabel}）暂未接入数据`}>
        <Input
          disabled={disabled || readOnly}
          value={value}
          placeholder={placeholder || `请选择${typeLabel}`}
          onChange={(e) => onChange?.(e.target.value)}
          style={style}
        />
      </Tooltip>
    );
  }

  // 公文规范字典 / 发文字号 → 专用浏览按钮（数据源为字典/文号规则）
  if (meta.browse === 'dict' || meta.browse === 'number') {
    return (
      <DictNumberField
        browserType={browserType as number}
        multiple={isBrowserTypeMultiple(browserType)}
        value={value}
        onChange={(v: any) => onChange?.(v)}
        disabled={disabled}
        readOnly={readOnly}
        placeholder={placeholder}
        showTypeTag={showTypeTag}
      />
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        width: '100%',
        minWidth: 0,
        ...style,
      }}
    >
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>
        <PersonOrgField
          browserType={browserType}
          // 单选/多选按类型语义显式传入（PersonOrgPicker 默认多选，不传会全变多选）
          multiple={isBrowserTypeMultiple(browserType)}
          value={value}
          onChange={(v: any) => onChange?.(v)}
          disabled={disabled}
          readOnly={readOnly}
          placeholder={placeholder || `请选择${typeLabel}`}
          variant={variant}
        />
      </div>
      {showTypeTag && (
        <Tag
          color="blue"
          title={`字段类型：${typeLabel}`}
          style={{ margin: 0, flexShrink: 0, fontSize: 11, lineHeight: '16px' }}
        >
          {typeLabel}
        </Tag>
      )}
    </div>
  );
};

export default BrowserControl;
