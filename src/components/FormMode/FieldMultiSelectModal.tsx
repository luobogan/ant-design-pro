import { DownOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Checkbox, Empty, Input, Modal, Space, Tag, Typography } from 'antd';
import React, { useEffect, useMemo, useRef, useState } from 'react';

const { Text } = Typography;

const scopeOfOption = (o: FieldMultiSelectOption): string => {
  const fromLabel = (String(o.label).match(/^\[([^\]]+)\]/) || [])[1];
  if (fromLabel) return fromLabel;
  const token = String(o.scope || '').trim();
  if (!token || token === 'main') return '主表';
  const m = token.match(/^dt(\d+)$/);
  return m ? `明细表${m[1]}` : (token || '字段');
};

/** 弹框内部勾选键：作用域 + 字段名 + 标签，避免主表/明细表同名字段互相联动 */
const optionKey = (o: FieldMultiSelectOption): string => `${scopeOfOption(o)}::${o.value}::${o.label}`;

const scopeToken = (scope: string): string => {
  const s = String(scope || '').trim();
  if (!s || s === '主表' || s === 'main') return 'main';
  const m = s.match(/^明细表\s*(\d+)$/);
  if (m) return `dt${m[1]}`;
  return s;
};

/** 带作用域的字段引用：main::flowno / dt1::budgettype */
const optionRef = (o: FieldMultiSelectOption): string => `${scopeToken(scopeOfOption(o))}::${o.value}`;

export interface FieldMultiSelectOption {
  label: string;
  value: string;
  scope?: string;
}

export interface FieldMultiSelectModalProps {
  open: boolean;
  title?: string;
  options: FieldMultiSelectOption[];
  value?: string[];
  multiple?: boolean;
  /** 分组标题是否可折叠，默认 true */
  collapsible?: boolean;
  /** 是否在列表选项文字里显示 [主表]/[明细表N] 前缀，默认 true；分组展示时可关闭 */
  showScopePrefix?: boolean;
  /** 是否在已选 Tag 里显示作用域前缀，默认 true（勾选后需要区分主表/明细表） */
  showScopePrefixInSelection?: boolean;
  /** value / onOk 的值形态：value=纯字段名（默认）；ref=作用域::字段名 */
  valueMode?: 'value' | 'ref';
  onOk: (values: string[]) => void;
  onCancel: () => void;
}

/** 通用字段选择弹框：支持搜索、按主表/明细表分组、单选/多选 */
const FieldMultiSelectModal: React.FC<FieldMultiSelectModalProps> = ({
  open,
  title = '选择字段',
  options,
  value = [],
  multiple = true,
  collapsible = true,
  showScopePrefix = true,
  showScopePrefixInSelection = true,
  valueMode = 'value',
  onOk,
  onCancel,
}) => {
  const [checkedKeys, setCheckedKeys] = useState<string[]>([]);
  const [keyword, setKeyword] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const valueKey = JSON.stringify(value || []);

  useEffect(() => {
    if (!open) return;
    const keys = (value || []).map((v) => {
      const raw = String(v);
      const matches = (o: FieldMultiSelectOption) => (
        valueMode === 'ref' ? optionRef(o) === raw || String(o.value) === raw : String(o.value) === raw
      );
      // 同名字段优先选中主表；历史配置不含作用域时也能正确回显
      const hit = optionsRef.current.find((o) => matches(o) && scopeOfOption(o) === '主表')
        || optionsRef.current.find(matches);
      return hit ? optionKey(hit) : raw;
    });
    setCheckedKeys(Array.from(new Set(keys)));
    setKeyword('');
    setCollapsed({});
    // valueKey 稳定化，避免调用方每次渲染新建 [] 导致勾选被重置
  }, [open, valueKey]);

  const groups = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const map = new Map<string, FieldMultiSelectOption[]>();
    options.forEach((o) => {
      if (kw && !`${o.label} ${o.value}`.toLowerCase().includes(kw)) return;
      const scope = scopeOfOption(o);
      const list = map.get(scope) || [];
      list.push(o);
      map.set(scope, list);
    });
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === '主表') return -1;
      if (b === '主表') return 1;
      return a.localeCompare(b);
    });
  }, [options, keyword]);

  const selectedOptions = options.filter((o) => checkedKeys.includes(optionKey(o)));
  const displayLabel = (label: string) => (showScopePrefix ? label : label.replace(/^\[[^\]]+\]\s*/, ''));
  const selectedLabel = (label: string) => (
    showScopePrefixInSelection ? label : label.replace(/^\[[^\]]+\]\s*/, '')
  );
  const isCollapsed = (scope: string) => (keyword ? false : !!collapsed[scope]);
  const toggleGroup = (scope: string) => setCollapsed((prev) => ({ ...prev, [scope]: !prev[scope] }));

  const toggle = (key: string, next: boolean) => {
    setCheckedKeys((prev) => {
      if (!multiple) return next ? [key] : [];
      return next ? Array.from(new Set([...prev, key])) : prev.filter((v) => v !== key);
    });
  };

  return (
    <Modal
      open={open}
      title={title}
      onCancel={onCancel}
      onOk={() => {
        const values = checkedKeys.map((key) => {
          const hit = optionsRef.current.find((o) => optionKey(o) === key);
          if (!hit) return key;
          return valueMode === 'ref' ? optionRef(hit) : String(hit.value);
        });
        onOk(Array.from(new Set(values)));
      }}
      okText="确定"
      cancelText="取消"
      width={560}
      destroyOnHidden
    >
      <Input
        allowClear
        prefix={<SearchOutlined />}
        placeholder="搜索字段标签 / 字段名"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
        style={{ marginBottom: 10 }}
      />
      <div style={{ maxHeight: 360, overflow: 'auto', border: '1px solid #f0f0f0', borderRadius: 6, padding: 8 }}>
        {groups.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配字段" />
        ) : groups.map(([scope, list]) => {
          const collapsedNow = isCollapsed(scope);
          return (
            <div key={scope} style={{ marginBottom: 10 }}>
              {collapsible ? (
                <button
                  type="button"
                  onClick={() => toggleGroup(scope)}
                  style={{
                    border: 0, background: 'transparent', padding: 0,
                    cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                  }}
                >
                  {collapsedNow ? <RightOutlined /> : <DownOutlined />}
                  <Text strong style={{ fontSize: 12 }}>{scope}（{list.length}）</Text>
                </button>
              ) : (
                <Text strong style={{ fontSize: 12 }}>{scope}（{list.length}）</Text>
              )}
              {!collapsedNow && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginTop: 4 }}>
                  {list.map((o, idx) => (
                    <Checkbox
                      key={`${scope}-${o.value}-${idx}`}
                      checked={checkedKeys.includes(optionKey(o))}
                      onChange={(e) => toggle(optionKey(o), e.target.checked)}
                      style={{ marginInlineStart: 0 }}
                    >
                      <span title={`${o.label} (${o.value})`}>{displayLabel(o.label)}</span>
                    </Checkbox>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 10, minHeight: 24 }}>
        <Text type="secondary" style={{ fontSize: 12, marginRight: 6 }}>已选择：</Text>
        <Space size={[4, 4]} wrap>
          {selectedOptions.length === 0 ? (
            <Text type="secondary" style={{ fontSize: 12 }}>未选择</Text>
          ) : selectedOptions.map((o, idx) => (
            <Tag key={`${o.value}-${idx}`} closable onClose={() => toggle(optionKey(o), false)}>
              {selectedLabel(o.label)}
            </Tag>
          ))}
        </Space>
      </div>
      <div style={{ marginTop: 8, textAlign: 'right' }}>
        <Button size="small" type="link" onClick={() => setCheckedKeys([])}>清空</Button>
      </div>
    </Modal>
  );
};

export default FieldMultiSelectModal;
