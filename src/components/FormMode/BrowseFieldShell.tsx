import React, { useEffect, useRef, useState } from 'react';
import { SearchOutlined } from '@ant-design/icons';
import { AutoComplete, Button, Tooltip } from 'antd';
import { splitIds } from './personOrg';

/**
 * 浏览按钮统一外层（E9 风格）
 *
 * 负责展示：已选蓝字项（可删除）+ 内嵌输入搜索 + 放大镜/浏览图标。
 * 候选来源、弹窗逻辑由各字段组件自己提供，本组件只统一外观与外层交互。
 */
export interface BrowseFieldItem {
  id: string;
  name: string;
  description?: string;
}

export interface BrowseFieldOption {
  value: string;
  label: React.ReactNode;
  title?: string;
}

export interface BrowseFieldShellProps {
  value?: any;
  items?: BrowseFieldItem[];
  options?: BrowseFieldOption[];
  searchText: string;
  loading?: boolean;
  multiple?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  onSearchTextChange: (text: string) => void;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenBrowse: () => void;
}

const BrowseFieldShell: React.FC<BrowseFieldShellProps> = ({
  value,
  items = [],
  options = [],
  searchText,
  loading,
  multiple = false,
  disabled,
  readOnly,
  placeholder,
  searchPlaceholder = '输入关键字搜索',
  emptyText,
  onSearchTextChange,
  onSelect,
  onRemove,
  onOpenBrowse,
}) => {
  const ids = splitIds(value);
  const [searchFocused, setSearchFocused] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const searchRef = useRef<any>(null);
  const blurTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current);
  }, []);
  const locked = disabled || readOnly;
  const itemMap = new Map(items.map((item) => [item.id, item]));

  const itemLabel = (id: string) => itemMap.get(id)?.name || id;
  const itemDetail = (id: string) => {
    const item = itemMap.get(id);
    if (!item) return id;
    return [item.name, item.description].filter(Boolean).join(' | ');
  };
  const selectedDetail = ids.map(itemDetail).join('\n');
  const visibleIds = ids.slice(0, 2);
  const focusSearch = () => {
    if (!locked) searchRef.current?.focus?.();
  };

  return (
    <div
      onClick={focusSearch}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        width: '100%',
        minWidth: 0,
        minHeight: 32,
        padding: '1px 6px',
        border: '1px solid #d9d9d9',
        borderRadius: 6,
        background: locked ? '#f5f5f5' : '#fff',
        cursor: locked ? 'not-allowed' : 'text',
        overflow: 'hidden',
        ...(searchFocused
          ? { borderColor: '#1677ff', boxShadow: '0 0 0 2px rgba(22,119,255,0.1)' }
          : {}),
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flex: '0 1 auto',
          minWidth: 0,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
        }}
      >
        {visibleIds.map((id) => (
          <span
            key={id}
            onMouseEnter={() => setHoveredId(id)}
            onMouseLeave={() => setHoveredId(null)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              maxWidth: 150,
              minWidth: 0,
              overflow: 'hidden',
            }}
          >
            <a
              href="#"
              aria-label={itemLabel(id)}
              title={itemDetail(id)}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
              style={{
                display: 'inline-block',
                maxWidth: 124,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                verticalAlign: 'bottom',
                color: '#1677ff',
                cursor: 'default',
                fontSize: 13,
              }}
            >
              {itemLabel(id)}
            </a>
            {!locked && (
              <button
                type="button"
                aria-label={`移除${itemLabel(id)}`}
                title="移除"
                onClick={(e) => { e.stopPropagation(); onRemove(id); }}
                style={{
                  flexShrink: 0,
                  width: 16,
                  height: 16,
                  padding: 0,
                  border: 0,
                  borderRadius: 2,
                  background: '#f5f5f5',
                  color: hoveredId === id ? '#1677ff' : '#666',
                  cursor: 'pointer',
                  lineHeight: '14px',
                  fontSize: 12,
                  opacity: 1,
                }}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {ids.length > 2 && (
          <Tooltip title={selectedDetail}>
            <span
              onClick={(e) => e.stopPropagation()}
              style={{ color: '#1677ff', fontSize: 13, whiteSpace: 'nowrap' }}
            >
              等 {ids.length} 项
            </span>
          </Tooltip>
        )}
      </div>
      <AutoComplete
        ref={searchRef}
        aria-label={searchPlaceholder}
        value={searchText}
        options={options}
        onSearch={onSearchTextChange}
        onChange={(v) => onSearchTextChange(v ?? '')}
        onSelect={(id) => {
          if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current);
          blurTimerRef.current = null;
          onSelect(String(id));
          onSearchTextChange('');
          searchRef.current?.focus?.();
        }}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => {
          setSearchFocused(false);
          // 失焦延迟清空：点击候选时 input 会先失焦，立即清空会让下拉在 onSelect 前卸载。
          if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current);
          blurTimerRef.current = window.setTimeout(() => {
            if (searchText.trim()) onSearchTextChange('');
            blurTimerRef.current = null;
          }, 200);
        }}
        placeholder={ids.length ? '' : (placeholder || (multiple ? `${searchPlaceholder}（可多选）` : searchPlaceholder))}
        disabled={locked}
        loading={loading}
        filterOption={false}
        popupMatchSelectWidth={false}
        getPopupContainer={(trigger) =>
          (trigger.closest('.ant-popover-inner') as HTMLElement | null) || document.body
        }
        variant="borderless"
        style={{ flex: '1 1 auto', minWidth: searchText || searchFocused ? 100 : 24, padding: 0 }}
        notFoundContent={emptyText}
      />
      {!locked && (
        <Button
          type="text"
          size="small"
          icon={<SearchOutlined />}
          onClick={(e) => { e.stopPropagation(); onOpenBrowse(); }}
          title="打开浏览框"
          aria-label="打开浏览框"
          style={{ padding: 0, flexShrink: 0 }}
        />
      )}
    </div>
  );
};

export default BrowseFieldShell;
