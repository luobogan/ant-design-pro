import React, { useMemo, useState } from 'react';
import { Input, Modal, Table } from 'antd';
import type { FormFieldOption } from '@/services/workflow';

/**
 * 通用浏览选择控件：只读输入框 + 搜索弹窗表格，返回选中的 id 字符串。
 *
 * 供 formSelect（对应表单）、browser（浏览框）等需要「点击输入框弹出表格选择」的场景共用，
 * 避免各页面/控件各写一套。值统一为字符串 id（与后端 VARCHAR 列一致）。
 */
export interface BrowsePickerProps {
  value?: any;
  /** 选中后回传字符串 id */
  onChange?: (id: string) => void;
  /** 候选项（名称/描述/值） */
  options: FormFieldOption[];
  loading?: boolean;
  disabled?: boolean;
  placeholder?: string;
  title?: string;
  emptyText?: string;
  /** 弹窗底部额外按钮（如「新建自定义表」） */
  footer?: React.ReactNode;
  style?: React.CSSProperties;
  /** 服务端搜索：传了则在搜索时调用它加载 options，否则用客户端过滤 */
  onSearch?: (keyword?: string) => void;
  /** 打开弹窗时加载数据（如浏览框 resolver） */
  onOpen?: () => void;
}

const BrowsePicker: React.FC<BrowsePickerProps> = ({
  value,
  onChange,
  options,
  loading,
  disabled,
  placeholder,
  title,
  emptyText,
  footer,
  style,
  onSearch,
  onOpen,
}) => {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const labelMap = useMemo(() => {
    const m: Record<string, string> = {};
    options.forEach((o) => { m[String(o.value)] = String(o.label ?? ''); });
    return m;
  }, [options]);
  const selectedLabel = value != null && value !== '' ? labelMap[String(value)] : undefined;
  const filtered = keyword ? options.filter((o) => String(o.label ?? '').includes(keyword)) : options;

  return (
    <>
      <Input
        readOnly
        value={selectedLabel}
        placeholder={placeholder || '请选择'}
        style={{ flex: 1, cursor: 'pointer', ...style }}
        disabled={disabled}
        onClick={() => { if (!disabled) { setKeyword(''); onOpen?.(); setOpen(true); } }}
      />
      <Modal
        title={title || '选择'}
        open={open}
        onCancel={() => setOpen(false)}
        width={680}
        footer={footer ?? null}
        destroyOnHidden
      >
        <Input.Search
          placeholder="搜索"
          allowClear
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onSearch={(kw) => onSearch?.(kw)}
          style={{ marginBottom: 12 }}
        />
        <Table<FormFieldOption>
          rowKey="value"
          size="small"
          loading={loading}
          dataSource={filtered}
          pagination={{ defaultPageSize: 8 }}
          locale={{ emptyText: emptyText || (loading ? '加载中...' : '暂无数据') }}
          columns={[
            { title: '名称', dataIndex: 'label' },
            { title: '描述', dataIndex: 'description', render: (t: any) => t || '-' },
            {
              title: '操作',
              width: 80,
              render: (_: any, r: FormFieldOption) => (
                <a onClick={() => { onChange?.(String(r.value)); setOpen(false); }}>选择</a>
              ),
            },
          ]}
        />
      </Modal>
    </>
  );
};

export default BrowsePicker;
