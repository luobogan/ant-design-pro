import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { AutoComplete, Button, Input, Modal, Space, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { getInstance, instancePicker, listDefinitions } from '@/services/workflow';

/**
 * 「相关流程」浏览按钮（既有规范 30 流程 / 31 多流程 / 32 归档流程）的运行时选择器。
 *
 * <p>值格式沿用 既有规范 数据格式：**id 逗号串**。数据源为 {@code GET /instance/picker}
 * （与「我的请求」同源，但不按发起人收口 → 全部可见实例）。</p>
 */

/** 实例 id → 标题 缓存（跨字段共享，避免重复请求） */
const titleCache = new Map<string, string>();

/** 兼容 R 包装：取 data；若已是裸对象则原样返回 */
const unwrap = (res: any): any => (res && res.data !== undefined ? res.data : res) || {};

/** 值（id 逗号串）→ id 数组 */
const splitIds = (v: any): string[] =>
  String(v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * 解析实例 id → 标题（用于字段回显 / 只读展示）。
 * 已解析过的 id 走缓存；取不到时降级显示 id，保证字段不会「看起来是空的」。
 */
export async function resolveInstanceNames(ids: string[]): Promise<{ id: string; name: string }[]> {
  const miss = Array.from(new Set(ids.filter((id) => id && !titleCache.has(id))));
  await Promise.all(
    miss.map(async (id) => {
      try {
        const d = unwrap(await getInstance(id));
        titleCache.set(id, d?.title || d?.processTitle || id);
      } catch {
        titleCache.set(id, id);
      }
    }),
  );
  return ids.map((id) => ({ id, name: titleCache.get(id) || id }));
}

export interface WfInstanceFieldProps {
  /** 是否多选（按浏览按钮类型语义由 BrowserControl 传入） */
  multiple?: boolean;
  value?: any;
  onChange?: (v: any) => void;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  /** 排除的实例ID（当前实例自身，避免把自己关联给自己） */
  excludeId?: string;
}

/** 「相关流程」字段控件：只读展示已选标题，点击弹出实例选择器 */
export const WfInstanceField: React.FC<WfInstanceFieldProps> = ({
  multiple = false,
  value,
  onChange,
  disabled,
  readOnly,
  placeholder,
  excludeId,
}) => {
  const ids = useMemo(() => splitIds(value), [value]);
  const idsKey = ids.join(',');
  const [names, setNames] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!ids.length) {
      setNames([]);
      return;
    }
    resolveInstanceNames(ids).then((r) => {
      if (alive) setNames(r);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  const display = names.map((n) => n.name).join('、');
  const locked = disabled || readOnly;

  return (
    <>
      <Input
        readOnly
        value={display}
        placeholder={placeholder || '请选择相关流程'}
        disabled={disabled}
        onClick={() => !locked && setOpen(true)}
        style={{ cursor: locked ? 'not-allowed' : 'pointer' }}
        suffix={
          locked ? undefined : (
            <Button
              type="link"
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
              }}
              style={{ padding: 0 }}
            >
              选择
            </Button>
          )
        }
      />
      {open && (
        <WfInstancePickerModal
          multiple={multiple}
          excludeId={excludeId}
          initialIds={ids}
          onCancel={() => setOpen(false)}
          onOk={(picked) => {
            // 选中即入缓存，避免关闭后再逐个回查标题
            picked.forEach((p) => titleCache.set(p.id, p.name));
            onChange?.(picked.map((p) => p.id).join(','));
            setOpen(false);
          }}
        />
      )}
    </>
  );
};

interface PickedItem {
  id: string;
  name: string;
}

/** 实例选择弹窗：关键字检索 + 分页 + 单/多选 */
const WfInstancePickerModal: React.FC<{
  multiple?: boolean;
  excludeId?: string;
  initialIds?: string[];
  onOk: (items: PickedItem[]) => void;
  onCancel: () => void;
}> = ({ multiple = false, excludeId, initialIds = [], onOk, onCancel }) => {
  const [keyword, setKeyword] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(1);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<PickedItem[]>([]);

  const load = useCallback(
    async (kw: string, page: number) => {
      setLoading(true);
      try {
        const res: any = await instancePicker({
          current: page,
          pageSize: 20,
          keyword: kw || undefined,
          excludeId,
        });
        const data = unwrap(res);
        const list: any[] = data?.records || [];
        setRows(list);
        setTotal(Number(data?.total) || 0);
        // 列表里已带标题，顺手缓存，回显时免回查
        list.forEach((r) => {
          const id = String(r?.id ?? '');
          if (id) titleCache.set(id, r?.title || id);
        });
      } finally {
        setLoading(false);
      }
    },
    [excludeId],
  );

  useEffect(() => {
    load('', 1);
  }, [load]);

  // 打开时把已有值回显为已选
  const initialKey = initialIds.join(',');
  useEffect(() => {
    let alive = true;
    if (!initialIds.length) return;
    resolveInstanceNames(initialIds).then((r) => {
      if (alive) setSelected(r);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);

  const columns: ColumnsType<any> = [
    {
      title: '流程标题',
      dataIndex: 'title',
      render: (t: any, r: any) => t || String(r?.id ?? ''),
    },
    { title: '状态', dataIndex: 'status', width: 100 },
    { title: '发起时间', dataIndex: 'startTime', width: 180 },
  ];

  return (
    <Modal open title="选择相关流程" width={800} onCancel={onCancel} onOk={() => onOk(selected)}>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Input.Search
          placeholder="按流程标题搜索"
          allowClear
          enterButton
          onSearch={(v) => {
            setKeyword(v);
            setCurrent(1);
            load(v, 1);
          }}
        />
        {selected.length > 0 && (
          <div>
            已选：
            {selected.map((s) => (
              <Tag
                key={s.id}
                closable
                onClose={() => setSelected(selected.filter((x) => x.id !== s.id))}
              >
                {s.name}
              </Tag>
            ))}
          </div>
        )}
        <Table
          rowKey={(r) => String(r?.id)}
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={{
            current,
            pageSize: 20,
            total,
            onChange: (p) => {
              setCurrent(p);
              load(keyword, p);
            },
          }}
          rowSelection={{
            type: multiple ? 'checkbox' : 'radio',
            selectedRowKeys: selected.map((s) => s.id),
            onChange: (_keys, selRows) => {
              setSelected(
                (selRows as any[]).map((r) => ({
                  id: String(r?.id),
                  name: r?.title || String(r?.id),
                })),
              );
            },
          }}
          onRow={(r) => ({
            onClick: () => {
              const item: PickedItem = { id: String(r?.id), name: r?.title || String(r?.id) };
              setSelected(
                multiple ? [...selected.filter((s) => s.id !== item.id), item] : [item],
              );
            },
          })}
        />
      </Space>
    </Modal>
  );
};

/** 流程定义 id → 名称缓存（与实例标题缓存分开） */
const definitionNameCache = new Map<string, string>();

export interface WfDefinitionFieldProps {
  /** 是否多选（33 流程定义=单选，34 多流程定义=多选） */
  multiple?: boolean;
  value?: any;
  onChange?: (v: any) => void;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
}

/**
 * 「流程定义」浏览按钮字段（33 流程定义 / 34 多流程定义）。
 *
 * 与 30/31/32 的「相关流程」不同，这里选的是**流程定义**（发布流程），
 * 数据源为 listDefinitions，值格式沿用 id 逗号串。
 */
export const WfDefinitionField: React.FC<WfDefinitionFieldProps> = ({
  multiple = false,
  value,
  onChange,
  disabled,
  readOnly,
  placeholder,
}) => {
  const ids = useMemo(() => splitIds(value), [value]);
  const [defs, setDefs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => splitIds(value));
  const [keyword, setKeyword] = useState('');
  /** 外层小输入框：空输入不展示候选；输入后才按关键字过滤（对齐 E9 浏览按钮 autocomplete） */
  const [searchText, setSearchText] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const searchRef = useRef<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res: any = await listDefinitions();
      const data = unwrap(res);
      const list: any[] = Array.isArray(data) ? data : data?.records || [];
      setDefs(list);
      list.forEach((d) => {
        const id = String(d?.id ?? '');
        if (id) definitionNameCache.set(id, String(d?.name ?? d?.procKey ?? id));
      });
    } catch {
      setDefs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const locked = disabled || readOnly;
  const filtered = keyword
    ? defs.filter((d) =>
        [d?.name, d?.procKey, d?.id].some((v) => String(v ?? '').toLowerCase().includes(keyword.toLowerCase())),
      )
    : defs;
  // 空关键字时 options 为空 → autocomplete 不弹候选；输入后才按名称/标识/ID 过滤
  const searchOptions = searchText.trim()
    ? defs
        .filter((d) =>
          [d?.name, d?.procKey, d?.id].some((v) =>
            String(v ?? '').toLowerCase().includes(searchText.trim().toLowerCase()),
          ),
        )
        .map((d) => {
          const id = String(d?.id ?? '');
          const name = String(d?.name ?? d?.procKey ?? id);
          const detail = [name, d?.procKey, d?.version != null ? `v${d.version}` : null, id]
            .filter(Boolean)
            .join(' | ');
          return {
            value: id,
            label: (
              <Tooltip title={detail} placement="right">
                <span>
                  {name}
                  {d?.procKey ? <span style={{ color: '#999', marginLeft: 8 }}>{d.procKey}</span> : null}
                </span>
              </Tooltip>
            ),
          };
        })
    : [];

  const pickDef = (id: string) => {
    if (!id) return;
    const next = multiple ? Array.from(new Set([...ids, id])) : [id];
    onChange?.(multiple ? next.join(',') : next[0]);
    setSearchText('');
    // 保持输入焦点，便于连续搜索添加下一项
    searchRef.current?.focus?.();
  };

  const definitionName = (id: string) => definitionNameCache.get(id) || id;
  const definitionDetail = (id: string) => {
    const d = defs.find((item) => String(item?.id) === id);
    if (!d) return definitionName(id);
    return [d.name ?? d.procKey ?? id, d.procKey, d.version != null ? `v${d.version}` : null, id]
      .filter(Boolean)
      .join(' | ');
  };
  const selectedDetail = ids.map(definitionDetail).join('\n');
  const visibleIds = ids.slice(0, 2);

  const removeDef = (id: string) => {
    const next = ids.filter((v) => v !== id);
    onChange?.(multiple ? next.join(',') : next[0] || '');
  };

  const focusSearch = () => {
    if (!locked) searchRef.current?.focus?.();
  };

  const confirmModal = () => {
    onChange?.(multiple ? selectedIds.join(',') : selectedIds[0] || '');
    setOpen(false);
  };

  const openModal = () => {
    setKeyword('');
    setSearchText('');
    setSearchFocused(false);
    setSelectedIds(ids);
    load();
    setOpen(true);
  };

  return (
    <>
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
          background: '#fff',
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
                aria-label={definitionName(id)}
                title={definitionDetail(id)}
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
                {definitionName(id)}
              </a>
              {!locked && (
                <button
                  type="button"
                  aria-label={`移除${definitionName(id)}`}
                  title="移除"
                  onClick={(e) => { e.stopPropagation(); removeDef(id); }}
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
          aria-label="流程定义搜索"
          value={searchText}
          options={searchOptions}
          onSearch={setSearchText}
          onChange={(v) => setSearchText(v ?? '')}
          onSelect={(id) => pickDef(String(id))}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder={ids.length ? '' : (placeholder || (multiple ? '输入关键字搜索流程定义（可多选）' : '输入关键字搜索流程定义'))}
          disabled={locked}
          loading={loading}
          filterOption={false}
          popupMatchSelectWidth={false}
          variant="borderless"
          style={{ flex: '1 1 auto', minWidth: searchText || searchFocused ? 100 : 24, padding: 0 }}
        />
        {!locked && (
          <Space size={0} style={{ flexShrink: 0 }}>
            <Button
              type="text"
              size="small"
              icon={<SearchOutlined />}
              onClick={(e) => { e.stopPropagation(); focusSearch(); }}
              title="输入关键字搜索流程定义"
              aria-label="输入关键字搜索流程定义"
              style={{ padding: 0 }}
            />
            <Button
              type="text"
              size="small"
              icon={<UnorderedListOutlined />}
              onClick={(e) => { e.stopPropagation(); openModal(); }}
              title="打开流程定义浏览框"
              aria-label="打开流程定义浏览框"
              style={{ padding: 0 }}
            />
          </Space>
        )}
      </div>
      <Modal
        title={multiple ? '选择流程定义（可多选）' : '选择流程定义'}
        open={open}
        onCancel={() => setOpen(false)}
        footer={(
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ color: '#666' }}>已选 {selectedIds.length} 项</span>
            <Space>
              <Button onClick={() => setSelectedIds([])}>清空已选</Button>
              <Button onClick={() => setOpen(false)}>取消</Button>
              <Button type="primary" onClick={confirmModal}>确定</Button>
            </Space>
          </div>
        )}
        width={760}
        destroyOnHidden
      >
        <Input.Search
          allowClear
          placeholder="搜索流程名称 / 流程标识 / ID"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onSearch={setKeyword}
          style={{ marginBottom: 12 }}
        />
        <Table<any>
          rowKey={(r) => String(r?.id)}
          size="small"
          loading={loading}
          dataSource={filtered}
          pagination={{ defaultPageSize: 10, showSizeChanger: false }}
          rowSelection={{
            type: multiple ? 'checkbox' : 'radio',
            selectedRowKeys: selectedIds,
            onChange: (keys) => setSelectedIds(keys.map(String)),
          }}
          onRow={(r) => ({
            onClick: (e) => {
              // checkbox/radio 自身会触发 rowSelection.onChange，行点击不能再切换一次
              if ((e.target as HTMLElement).closest('.ant-checkbox-wrapper, .ant-radio-wrapper')) return;
              const id = String(r?.id);
              setSelectedIds((prev) => multiple
                ? (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id])
                : [id]);
            },
          })}
          columns={[
            { title: '流程名称', dataIndex: 'name', ellipsis: true },
            { title: '流程标识', dataIndex: 'procKey', ellipsis: true },
            {
              title: '版本',
              dataIndex: 'version',
              width: 80,
              render: (v: any) => (v != null ? `v${v}` : '-'),
            },
            { title: 'ID', dataIndex: 'id', width: 140, ellipsis: true },
          ]}
        />
      </Modal>
    </>
  );
};

export default WfInstanceField;
