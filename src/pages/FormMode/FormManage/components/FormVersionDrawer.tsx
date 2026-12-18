import {
  Button,
  Descriptions,
  Drawer,
  Grid,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  diffFormVersions,
  getFormVersion,
  listFormVersionLogs,
  listFormVersions,
  rollbackFormVersion,
  type FormFieldChange,
  type FormVersion,
  type FormVersionDiff,
  type FormVersionDiffEntry,
  type FormVersionLog,
} from '@/services/formmode/formVersionApi';

const CHANGE_LABEL: Record<string, { color: string; text: string }> = {
  CREATE: { color: 'green', text: '创建' },
  UPDATE: { color: 'blue', text: '更新' },
  ROLLBACK: { color: 'volcano', text: '回滚' },
  MANUAL: { color: 'purple', text: '手动' },
};

const ACTION_LABEL: Record<string, { color: string; text: string }> = {
  VERSION_CREATE: { color: 'green', text: '生成版本' },
  ROLLBACK: { color: 'volcano', text: '回滚' },
  VIEW: { color: 'default', text: '查看' },
  DIFF: { color: 'blue', text: '对比' },
  DDL_EXEC: { color: 'gold', text: 'DDL执行' },
};

const DIFF_LABEL: Record<string, { color: string; text: string }> = {
  added: { color: 'green', text: '新增' },
  removed: { color: 'red', text: '删除' },
  changed: { color: 'orange', text: '修改' },
};

const SECTION_LABEL: Record<string, string> = {
  BASIC: '表单属性',
  FIELD: '字段定义',
  OPTION: '字段选项',
  EXTEND: '字段扩展',
  LAYOUT: '表单布局',
  LAYOUT_TYPE_NAME: '布局类型名',
  GROUP: '明细表组',
  FOREIGN_KEY: '外键',
  INDEX: '索引',
};

export interface FormVersionDrawerProps {
  open: boolean;
  formId?: string;
  formName?: string;
  onClose: () => void;
}

/**
 * 表单结构版本管理抽屉：版本列表、差异对比、回滚、变更日志。
 */
const FormVersionDrawer: React.FC<FormVersionDrawerProps> = ({ open, formId, formName, onClose }) => {
  const screens = Grid.useBreakpoint();
  const [activeTab, setActiveTab] = useState('versions');

  const [versions, setVersions] = useState<FormVersion[]>([]);
  const [versionPage, setVersionPage] = useState({ current: 1, pageSize: 20, total: 0 });
  const [versionLoading, setVersionLoading] = useState(false);
  const [fromId, setFromId] = useState<string | undefined>();
  const [toId, setToId] = useState<string | undefined>();

  const [logs, setLogs] = useState<FormVersionLog[]>([]);
  const [logPage, setLogPage] = useState({ current: 1, pageSize: 20, total: 0 });
  const [logAction, setLogAction] = useState<string | undefined>();
  const [logLoading, setLogLoading] = useState(false);

  const [diffOpen, setDiffOpen] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffData, setDiffData] = useState<FormVersionDiff>();

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<FormVersion>();

  const [logDetailOpen, setLogDetailOpen] = useState(false);
  const [logDetail, setLogDetail] = useState<FormVersionLog>();
  const logDetailJson = useMemo(() => {
    if (!logDetail?.detailJson) return null;
    try {
      return JSON.parse(logDetail.detailJson);
    } catch {
      return null;
    }
  }, [logDetail]);

  const loadVersions = useCallback(async (page: number) => {
    if (!formId) return;
    setVersionLoading(true);
    try {
      const result = await listFormVersions(formId, page, versionPage.pageSize);
      const records = result?.records || [];
      setVersions(records);
      setVersionPage({ current: result?.current || page, pageSize: versionPage.pageSize, total: result?.total || 0 });
      setFromId((prev) => prev || records[1]?.id);
      setToId((prev) => prev || records[0]?.id);
    } catch (error) {
      message.error('加载版本列表失败');
    } finally {
      setVersionLoading(false);
    }
  }, [formId, versionPage.pageSize]);

  const loadLogs = useCallback(async (page: number, action?: string) => {
    if (!formId) return;
    setLogLoading(true);
    try {
      const result = await listFormVersionLogs(formId, page, logPage.pageSize, action);
      setLogs(result?.records || []);
      setLogPage({ current: result?.current || page, pageSize: logPage.pageSize, total: result?.total || 0 });
    } catch (error) {
      message.error(`加载版本日志失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setLogLoading(false);
    }
  }, [formId, logPage.pageSize]);

  useEffect(() => {
    if (!open || !formId) return;
    setFromId(undefined);
    setToId(undefined);
    setActiveTab('versions');
    loadVersions(1);
    loadLogs(1, logAction);
  }, [open, formId, loadVersions, loadLogs, logAction]);

  const handleDiff = async () => {
    if (!fromId || !toId) {
      message.warning('请选择两个版本进行对比');
      return;
    }
    setDiffOpen(true);
    setDiffLoading(true);
    try {
      setDiffData(await diffFormVersions(fromId, toId));
    } catch (error) {
      message.error('版本对比失败');
    } finally {
      setDiffLoading(false);
    }
  };

  const handleDetail = async (version: FormVersion) => {
    try {
      setDetail(await getFormVersion(version.id));
      setDetailOpen(true);
    } catch (error) {
      message.error('读取版本详情失败');
    }
  };

  const handleLogDetail = (log: FormVersionLog) => {
    setLogDetail(log);
    setLogDetailOpen(true);
  };

  const handleRollback = async (version: FormVersion) => {
    try {
      await rollbackFormVersion(version.id);
      message.success(`已回滚到 ${version.versionLabel}，并生成新版本`);
      loadVersions(1);
      loadLogs(1, logAction);
    } catch (error) {
      message.error('回滚失败');
    }
  };

  const versionColumns: ColumnsType<FormVersion> = [
    {
      title: '版本',
      dataIndex: 'versionLabel',
      width: 88,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '类型',
      dataIndex: 'changeType',
      width: 88,
      render: (value: string) => {
        const meta = CHANGE_LABEL[value] || { color: 'default', text: value || '-' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '变更摘要', dataIndex: 'changeSummary', ellipsis: true },
    {
      title: '变化字段',
      dataIndex: 'changedFields',
      ellipsis: true,
      render: (fields: FormFieldChange[]) =>
        (fields || []).map((f) => f.fieldLabel || f.fieldName).join('、') || '-',
    },
    { title: '操作人', dataIndex: 'operatorName', width: 110 },
    { title: '变更时间', dataIndex: 'createTime', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 190,
      fixed: screens.xs ? undefined : 'right',
      render: (_: any, record: FormVersion) => (
        <Space size="small" wrap>
          <Button type="link" size="small" onClick={() => handleDetail(record)}>
            详情
          </Button>
          <Popconfirm
            title={`确认回滚到 ${record.versionLabel}？`}
            description="当前结构将被目标版本覆盖，并自动生成一条回滚版本。"
            okText="确认回滚"
            cancelText="取消"
            onConfirm={() => handleRollback(record)}
          >
            <Button type="link" size="small" danger>
              回滚
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const logColumns: ColumnsType<FormVersionLog> = [
    {
      title: '动作',
      dataIndex: 'action',
      width: 100,
      render: (value: string) => {
        const meta = ACTION_LABEL[value] || { color: 'default', text: value || '-' };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '版本', dataIndex: 'versionNo', width: 80, render: (value: number) => (Number(value) > 0 ? `v${value}` : '-') },
    { title: '摘要', dataIndex: 'changeSummary', ellipsis: true },
    { title: '操作人', dataIndex: 'operatorName', width: 110 },
    { title: '时间', dataIndex: 'createTime', width: 170 },
    {
      title: '详情',
      key: 'logDetail',
      width: 72,
      fixed: screens.xs ? undefined : 'right',
      render: (_: any, record: FormVersionLog) => (
        <Button type="link" size="small" onClick={() => handleLogDetail(record)}>
          查看
        </Button>
      ),
    },
  ];

  const diffColumns: ColumnsType<FormVersionDiffEntry> = [
    {
      title: '类型',
      dataIndex: 'changeType',
      width: 80,
      render: (value: string) => {
        const meta = DIFF_LABEL[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    { title: '对象', dataIndex: 'key', width: 180, ellipsis: true },
    { title: '属性', dataIndex: 'field', width: 140, ellipsis: true },
    { title: '变更前', dataIndex: 'oldValue', ellipsis: true },
    { title: '变更后', dataIndex: 'newValue', ellipsis: true },
  ];

  const diffItems = useMemo(() => {
    const groups = new Map<string, FormVersionDiffEntry[]>();
    (diffData?.entries || []).forEach((entry) => {
      groups.set(entry.section, [...(groups.get(entry.section) || []), entry]);
    });
    return Array.from(groups.entries()).map(([section, entries]) => ({
      key: section,
      label: `${SECTION_LABEL[section] || section}（${entries.length}）`,
      children: (
        <Table<FormVersionDiffEntry>
          size="small"
          rowKey={(row) => `${row.section}-${row.key}-${row.field}`}
          columns={diffColumns}
          dataSource={entries}
          pagination={false}
          scroll={{ x: 720 }}
        />
      ),
    }));
  }, [diffData]);

  const versionOptions = versions.map((version) => ({
    value: version.id,
    label: `${version.versionLabel}（${version.changeSummary || '-'}）`,
  }));

  return (
    <>
      <Drawer
        title={`表单版本管理${formName ? `：${formName}` : ''}`}
        open={open}
        onClose={onClose}
        width={screens.xs ? '100%' : 880}
        destroyOnHidden
      >
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'versions',
              label: '版本列表',
              children: (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Space wrap>
                    <Select
                      style={{ width: screens.xs ? 150 : 230 }}
                      placeholder="基准版本"
                      value={fromId}
                      onChange={setFromId}
                      options={versionOptions}
                    />
                    <span>对比</span>
                    <Select
                      style={{ width: screens.xs ? 150 : 230 }}
                      placeholder="目标版本"
                      value={toId}
                      onChange={setToId}
                      options={versionOptions}
                    />
                    <Button onClick={handleDiff}>差异对比</Button>
                    <Button onClick={() => loadVersions(versionPage.current)}>刷新</Button>
                  </Space>
                  <Table<FormVersion>
                    rowKey="id"
                    size="small"
                    loading={versionLoading}
                    columns={versionColumns}
                    dataSource={versions}
                    scroll={{ x: 900 }}
                    pagination={{
                      current: versionPage.current,
                      pageSize: versionPage.pageSize,
                      total: versionPage.total,
                      onChange: (page) => loadVersions(page),
                      showSizeChanger: false,
                    }}
                    locale={{ emptyText: '暂无版本记录，保存一次表单结构后自动生成' }}
                  />
                </Space>
              ),
            },
            {
              key: 'logs',
              label: '变更日志',
              children: (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Space wrap>
                    <Select
                      allowClear
                      style={{ width: 180 }}
                      placeholder="全部动作"
                      value={logAction}
                      onChange={(value) => {
                        setLogAction(value);
                        loadLogs(1, value);
                      }}
                      options={[
                        { value: 'VERSION_CREATE', label: '生成版本' },
                        { value: 'ROLLBACK', label: '回滚' },
                        { value: 'VIEW', label: '查看' },
                        { value: 'DIFF', label: '对比' },
                        { value: 'DDL_EXEC', label: 'DDL执行' },
                      ]}
                    />
                    <Button onClick={() => loadLogs(logPage.current, logAction)}>刷新</Button>
                  </Space>
                  <Table<FormVersionLog>
                    rowKey="id"
                    size="small"
                    loading={logLoading}
                    columns={logColumns}
                    dataSource={logs}
                    scroll={{ x: 760 }}
                    pagination={{
                      current: logPage.current,
                      pageSize: logPage.pageSize,
                      total: logPage.total,
                      onChange: (page) => loadLogs(page, logAction),
                      showSizeChanger: false,
                    }}
                    locale={{ emptyText: '暂无变更日志' }}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Drawer>

      <Modal
        title="版本差异对比"
        open={diffOpen}
        onCancel={() => setDiffOpen(false)}
        footer={null}
        width={screens.xs ? '100%' : 900}
        destroyOnHidden
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions size="small" column={screens.xs ? 1 : 2} bordered>
            <Descriptions.Item label="对比范围">
              v{diffData?.fromVersionNo ?? '-'} → v{diffData?.toVersionNo ?? '-'}
            </Descriptions.Item>
            <Descriptions.Item label="差异统计">
              新增 {diffData?.addedCount ?? 0} / 删除 {diffData?.removedCount ?? 0} / 修改{' '}
              {diffData?.changedCount ?? 0}
            </Descriptions.Item>
          </Descriptions>
          {diffItems.length > 0 ? (
            <Tabs size="small" items={diffItems} />
          ) : (
            <div style={{ textAlign: 'center', padding: 24, color: '#999' }}>
              {diffLoading ? '正在计算差异…' : '两个版本的结构一致'}
            </div>
          )}
        </Space>
      </Modal>

      <Modal
        title={`版本详情：${detail?.versionLabel || ''}`}
        open={detailOpen}
        onCancel={() => setDetailOpen(false)}
        footer={null}
        width={720}
        destroyOnHidden
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="变更类型">{detail?.changeType || '-'}</Descriptions.Item>
            <Descriptions.Item label="变更摘要">{detail?.changeSummary || '-'}</Descriptions.Item>
            <Descriptions.Item label="操作人">{detail?.operatorName || '-'}</Descriptions.Item>
            <Descriptions.Item label="变更时间">{detail?.createTime || '-'}</Descriptions.Item>
          </Descriptions>
          {(detail?.changedFields || []).length > 0 ? (
            <Table
              size="small"
              rowKey={(row) => `${row.fieldName}-${row.detailTable}`}
              dataSource={detail?.changedFields || []}
              pagination={false}
              scroll={{ x: 640 }}
              columns={[
                {
                  title: '字段',
                  dataIndex: 'fieldLabel',
                  render: (_: any, row: FormFieldChange) => `${row.fieldLabel || row.fieldName}（${row.fieldName}）`,
                },
                {
                  title: '动作',
                  dataIndex: 'changeType',
                  width: 80,
                  render: (value: string) => {
                    const meta = DIFF_LABEL[value] || { color: 'default', text: value };
                    return <Tag color={meta.color}>{meta.text}</Tag>;
                  },
                },
                {
                  title: '变化属性',
                  dataIndex: 'changes',
                  render: (changes: any[]) =>
                    (changes || [])
                      .map((c) => `${c.propertyLabel}: ${c.oldValue ?? '-'} → ${c.newValue ?? '-'}`)
                      .join('；') || '-',
                },
              ]}
            />
          ) : (
            <div style={{ textAlign: 'center', color: '#999', padding: 16 }}>本次保存没有字段值变化</div>
          )}
        </Space>
      </Modal>

      <Modal
        title={`日志详情：${ACTION_LABEL[logDetail?.action || '']?.text || logDetail?.action || '-'}`}
        open={logDetailOpen}
        onCancel={() => setLogDetailOpen(false)}
        footer={null}
        width={720}
        destroyOnHidden
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="动作">
              {ACTION_LABEL[logDetail?.action || '']?.text || logDetail?.action || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="版本">
              {Number(logDetail?.versionNo) > 0 ? `v${logDetail.versionNo}` : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="摘要">{logDetail?.changeSummary || '-'}</Descriptions.Item>
            <Descriptions.Item label="操作人">{logDetail?.operatorName || '-'}</Descriptions.Item>
            <Descriptions.Item label="时间">{logDetail?.createTime || '-'}</Descriptions.Item>
            <Descriptions.Item label="执行结果">
              {logDetailJson == null ? (
                '-'
              ) : logDetailJson.success === true ? (
                <Tag color="green">成功</Tag>
              ) : (
                <Tag color="red">失败</Tag>
              )}
            </Descriptions.Item>
          </Descriptions>
          {(logDetailJson?.statements || []).length > 0 && (
            <div>
              <div style={{ marginBottom: 8 }}>执行语句</div>
              <div style={{ maxHeight: 240, overflow: 'auto', background: '#fafafa', padding: 12 }}>
                {(logDetailJson.statements as string[]).map((statement, index) => (
                  <div key={index}><code>{statement}</code></div>
                ))}
              </div>
            </div>
          )}
          {logDetailJson?.error ? (
            <div>
              <div style={{ marginBottom: 8 }}>错误信息</div>
              <pre style={{ whiteSpace: 'pre-wrap', color: '#cf1322', background: '#fff1f0', padding: 12 }}>
                {String(logDetailJson.error)}
              </pre>
            </div>
          ) : null}
          {!logDetail?.detailJson && (
            <div style={{ color: '#999' }}>该日志无详情内容</div>
          )}
        </Space>
      </Modal>
    </>
  );
};

export default FormVersionDrawer;
