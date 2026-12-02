import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Button, Card, Form, Input, InputNumber, message, Modal, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { request } from '@umijs/max';
import React, { useEffect, useRef, useState } from 'react';

interface RegionItem {
  id: string;
  code: string;
  name: string;
  parentCode: string;
  ancestors?: string;
  level?: number;
  sort?: number;
  remark?: string;
}

interface RegionOption {
  value: string;
  label: string;
  isLeaf: boolean;
  loading?: boolean;
  children?: RegionOption[];
}

const levelFromCode = (code: string): number => {
  if (!code || code === '00') return 0;
  if (code.length <= 2) return 1;
  if (code.length <= 4) return 2;
  if (code.length <= 6) return 3;
  return 4;
};

const Region: React.FC = () => {
  const optionsRef = useRef<RegionOption[]>([]);
  const [options, setOptions] = useState<RegionOption[]>([]);
  const treeDataRef = useRef<DataNode[]>([]);
  const [treeData, setTreeData] = useState<DataNode[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [allRows, setAllRows] = useState<RegionItem[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form] = Form.useForm();
  const actionRef = useRef<ActionType | undefined>(undefined);

  const loadChildren = async (parentCode: string): Promise<RegionOption[]> => {
    const response = await request<{
      code: number;
      success: boolean;
      data?: any[];
    }>('/api/blade-system/region/lazy-tree', {
      method: 'GET',
      params: { parentCode },
    });
    return (response?.data || []).map((item: any) => ({
      value: String(item.value ?? item.code ?? ''),
      label: String(item.title ?? item.name ?? ''),
      isLeaf: !item.hasChildren,
    }));
  };

  const toTreeNodes = (list: RegionOption[]): DataNode[] =>
    list.map((item) => ({
      key: item.value,
      value: item.value,
      title: item.label,
      isLeaf: item.isLeaf,
    }));

  const reloadTree = async () => {
    const list = await loadChildren('00');
    optionsRef.current = list;
    setOptions(list);
    treeDataRef.current = toTreeNodes(list);
    setTreeData(treeDataRef.current);
  };

  const reloadAllRows = async () => {
    const rows: RegionItem[] = [];
    let current = 1;
    while (true) {
      const response = await request<{
        code: number;
        success: boolean;
        data?: { records?: RegionItem[]; total?: number };
      }>('/api/blade-system/region/list', {
        method: 'GET',
        params: { current, size: 500 },
      });
      const batch = response?.data?.records || [];
      rows.push(...batch);
      if (!batch.length || rows.length >= (response?.data?.total || 0)) break;
      current += 1;
    }
    setAllRows(rows);
  };

  useEffect(() => {
    reloadTree();
    reloadAllRows();
  }, []);

  useEffect(() => {
    actionRef.current?.reload();
  }, [selectedCode, allRows.length]);

  const findTreeNode = (nodes: DataNode[], key: string): DataNode | undefined => {
    for (const node of nodes) {
      if (String(node.key) === key) return node;
      const found = node.children && findTreeNode(node.children, key);
      if (found) return found;
    }
    return undefined;
  };

  const updateTreeNode = (nodes: DataNode[], key: string, children: DataNode[]): DataNode[] =>
    nodes.map((node) => {
      if (String(node.key) === key) return { ...node, children };
      if (!node.children) return node;
      return { ...node, children: updateTreeNode(node.children, key, children) };
    });

  const loadCascaderData = async (selectedOptions: RegionOption[]) => {
    const target = selectedOptions[selectedOptions.length - 1];
    if (!target || target.isLeaf || target.children) return;
    target.loading = true;
    setOptions([...optionsRef.current]);
    try {
      target.children = await loadChildren(target.value);
    } finally {
      target.loading = false;
      setOptions([...optionsRef.current]);
    }
  };

  const loadTreeData = async (node: DataNode) => {
    const code = String(node.value ?? node.key ?? '');
    if (!code || findTreeNode(treeDataRef.current, code)?.children) return;
    const children = toTreeNodes(await loadChildren(code));
    treeDataRef.current = updateTreeNode(treeDataRef.current, code, children);
    setTreeData(treeDataRef.current);
  };

  const selectedRow = allRows.find((row) => row.code === selectedCode);

  const openAdd = () => {
    setEditing(false);
    form.resetFields();
    form.setFieldsValue({
      parentCode: selectedCode || '00',
      level: levelFromCode(selectedCode) + 1,
      sort: 0,
    });
    setModalOpen(true);
  };

  const openEdit = () => {
    if (!selectedRow) return;
    setEditing(true);
    form.resetFields();
    form.setFieldsValue({
      code: selectedRow.code,
      name: selectedRow.name,
      parentCode: selectedRow.parentCode,
      level: selectedRow.level || levelFromCode(selectedRow.code),
      sort: selectedRow.sort || 0,
      remark: selectedRow.remark || '',
    });
    setModalOpen(true);
  };

  const submitForm = async () => {
    const values = await form.validateFields();
    const payload = {
      ...values,
      code: String(values.code).trim(),
      parentCode: String(values.parentCode || '00').trim(),
      level: Number(values.level || 1),
      sort: Number(values.sort || 0),
    };
    const response = await request<{ code: number; success: boolean; msg?: string }>(
      '/api/blade-system/region/submit',
      { method: 'POST', data: payload },
    );
    if (response?.success === false) {
      message.error(response?.msg || '保存失败');
      return;
    }
    message.success('保存成功');
    setModalOpen(false);
    setSelectedCode(payload.code);
    await Promise.all([reloadTree(), reloadAllRows()]);
  };

  const removeSelected = () => {
    if (!selectedRow) return;
    Modal.confirm({
      title: '确认删除',
      content: `确定删除「${selectedRow.name}」吗？存在子节点时无法删除。`,
      onOk: async () => {
        const response = await request<{ code: number; success: boolean; msg?: string }>(
          '/api/blade-system/region/remove',
          { method: 'POST', params: { id: selectedRow.code } },
        );
        if (response?.success === false) {
          message.error(response?.msg || '删除失败');
          return;
        }
        message.success('删除成功');
        setSelectedCode('');
        await Promise.all([reloadTree(), reloadAllRows()]);
      },
    });
  };

  const columns: ProColumns<RegionItem>[] = [
    {
      title: '行政区划',
      dataIndex: 'code',
      valueType: 'cascader',
      hideInTable: true,
      fieldProps: {
        options,
        loadData: loadCascaderData,
        changeOnSelect: true,
        allowClear: true,
        showSearch: true,
        placeholder: '省 / 市 / 区 级联选择',
        style: { width: '100%' },
      },
      search: {
        transform: (value: any) => {
          const path = Array.isArray(value) ? value : [];
          return { code: path.length ? path[path.length - 1] : undefined };
        },
      },
    },
    { title: '区划编号', dataIndex: 'code', width: 140, search: false },
    { title: '区划名称', dataIndex: 'name', search: true },
    {
      title: '上级编号',
      dataIndex: 'parentCode',
      width: 140,
      search: false,
      render: (_, record) => record.parentCode || '—',
    },
    { title: '层级', dataIndex: 'level', width: 80, search: false },
    { title: '排序', dataIndex: 'sort', width: 80, search: false },
  ];

  return (
    <PageContainer title="行政区划" breadcrumbRender={false}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <Card
          title="行政区划树"
          size="small"
          style={{ width: 260, flexShrink: 0 }}
          bodyStyle={{ padding: 8, maxHeight: 620, overflow: 'auto' }}
          extra={<Button size="small" type="link" onClick={() => setSelectedCode('')}>全部</Button>}
        >
          <Tree
            treeData={treeData}
            loadData={loadTreeData}
            blockNode
            expandedKeys={expandedKeys}
            onExpand={(keys) => setExpandedKeys(keys)}
            selectedKeys={selectedCode ? [selectedCode] : []}
            onSelect={(keys, info) => {
              const code = String(keys[0] ?? '');
              setSelectedCode(code);
              if (code) {
                if (!info.node.children) loadTreeData(info.node);
                setExpandedKeys((prev) => (prev.includes(code) ? prev : [...prev, code]));
              }
            }}
            style={{ minWidth: 220 }}
          />
        </Card>

        <div style={{ flex: 1, minWidth: 0 }}>
          <ProTable<RegionItem>
            actionRef={actionRef}
            rowKey="id"
            columns={columns}
            search={{ labelWidth: 'auto' }}
            pagination={{ pageSize: 20, showSizeChanger: true }}
            toolBarRender={() => [
              <Button key="add" type="primary" onClick={openAdd} disabled={!selectedCode}>新增下级</Button>,
              <Button key="edit" onClick={openEdit} disabled={!selectedRow}>编辑</Button>,
              <Button key="delete" danger onClick={removeSelected} disabled={!selectedRow}>删除</Button>,
            ]}
            request={async (params) => {
              let rows = allRows;
              if (selectedCode) {
                rows = rows.filter((row) => row.code === selectedCode || row.code.startsWith(selectedCode));
              }
              if (params.code) {
                const code = String(params.code);
                rows = rows.filter((row) => row.code === code || row.code.startsWith(code));
              }
              if (params.name) {
                const name = String(params.name);
                rows = rows.filter((row) => row.name.includes(name));
              }
              const current = Number(params.current) || 1;
              const pageSize = Number(params.pageSize) || 20;
              return {
                data: rows.slice((current - 1) * pageSize, current * pageSize),
                total: rows.length,
                success: true,
              };
            }}
          />
        </div>
      </div>

      <Modal
        open={modalOpen}
        title={editing ? '编辑行政区划' : '新增下级行政区划'}
        onCancel={() => setModalOpen(false)}
        onOk={submitForm}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item label="区划编号" name="code" rules={[{ required: true, message: '请输入区划编号' }]}>
            <Input disabled={editing} placeholder="如 110101" />
          </Form.Item>
          <Form.Item label="区划名称" name="name" rules={[{ required: true, message: '请输入区划名称' }]}>
            <Input placeholder="如 东城区" />
          </Form.Item>
          <Form.Item label="父级编号" name="parentCode" rules={[{ required: true, message: '请输入父级编号' }]}>
            <Input disabled={editing} placeholder="如 1101" />
          </Form.Item>
          <Form.Item label="层级" name="level" rules={[{ required: true, message: '请输入层级' }]}>
            <InputNumber min={1} max={5} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="排序" name="sort">
            <InputNumber style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="备注" name="remark">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default Region;
