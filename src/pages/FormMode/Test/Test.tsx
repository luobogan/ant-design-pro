import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';

import {
  cleanupWorkflowTest,
  getWorkflowTest,
  listWorkflowTest,
  removeWorkflowTest,
  type WfTestLogItem,
} from '@/services/workflow';
import { pickPayload } from '@/utils/utils';

/**
 * 流程测试 / 调试（独立菜单页，已废弃）
 *
 * 当前业务策略：所有流程不再使用该入口。新流程必须先在流程设计页发布，
 * 再从「新建流程 / 已发布流程」发起。
 *
 * 本页只保留历史测试记录、日志查看和历史测试数据清理，
 * 不再发起新的测试实例、自动测试、一键测试或影子比对。
 */
const WorkflowTestPage: React.FC = () => {
  /** 兼容旧链接：?defId=xxx 时只查看该流程的历史测试记录（雪花 ID 按字符串处理） */
  const defId = useMemo(() => {
    if (typeof window === 'undefined') return undefined;
    return new URLSearchParams(window.location.search).get('defId') || undefined;
  }, []);

  const [history, setHistory] = useState<WfTestLogItem[]>([]);
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [logView, setLogView] = useState<{ title: string; content: string } | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res: any = await listWorkflowTest(defId);
      setHistory(pickPayload(res) || []);
    } catch {
      setHistory([]);
    } finally {
      setLoading(false);
    }
  }, [defId]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const visibleHistory = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    if (!k) return history;
    return history.filter((r: any) =>
      [r.defName, r.procKey, r.testUserName, r.summary]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(k)),
    );
  }, [history, keyword]);

  const viewHistory = async (id: any) => {
    try {
      const res: any = await getWorkflowTest(id);
      const d = pickPayload(res);
      if (!d) {
        message.error('记录不存在');
        return;
      }
      setLogView({
        title: `历史测试记录 #${id}`,
        content: d.logContent || d.summary || '（无日志）',
      });
    } catch (e: any) {
      message.error(e?.msg || '加载失败');
    }
  };

  const delHistory = (ids: any[]) => {
    Modal.confirm({
      title: `确定删除 ${ids.length} 条历史测试记录吗？`,
      content: '仅删除测试日志，不会删除流程实例。如需一并清理实例，请使用下方「清理历史测试数据」。',
      onOk: async () => {
        try {
          await removeWorkflowTest(ids);
          message.success('已删除');
          loadHistory();
        } catch (e: any) {
          message.error(e?.msg || '删除失败');
        }
      },
    });
  };

  const cleanupHistoryData = async () => {
    try {
      const res: any = await cleanupWorkflowTest(defId);
      if ((res?.success ?? res?.data?.success) === false) {
        message.error(res?.msg || '清理失败');
        return;
      }
      message.success(`已清理 ${pickPayload(res) ?? 0} 条历史测试实例`);
      loadHistory();
    } catch (e: any) {
      message.error(e?.msg || '清理失败');
    }
  };

  const columns = [
    {
      title: '流程',
      dataIndex: 'defName',
      render: (v: string, r: any) => (
        <div>
          <div title={v || '-'} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {v || r.procKey || '-'}
          </div>
          <div style={{ fontSize: 12, color: '#999' }}>
            {r.testTime || '-'}
            {r.testUserName ? ` · ${r.testUserName}` : ''}
          </div>
        </div>
      ),
    },
    {
      title: '结论',
      dataIndex: 'testStatus',
      width: 88,
      render: (s: number) => {
        if (s === 1) return <Tag color="green">通过</Tag>;
        if (s === 2) return <Tag color="orange">中断</Tag>;
        if (s === 3) return <Tag color="processing">进行中</Tag>;
        return <Tag color="red">未通过</Tag>;
      },
    },
    {
      title: '节点',
      width: 64,
      render: (_: any, r: any) => `${r.nodePassed ?? 0}/${r.nodeTotal ?? 0}`,
    },
    {
      title: '操作',
      width: 110,
      render: (_: any, r: any) => (
        <Space size={4}>
          <Button type="link" size="small" onClick={() => viewHistory(r.id)}>
            日志
          </Button>
          <Button type="link" size="small" danger onClick={() => delHistory([r.id])}>
            删除记录
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: 16 }}>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        流程测试 / 调试（已废弃）
      </Typography.Title>

      <Alert
        type="error"
        showIcon
        style={{ marginBottom: 12 }}
        message="该入口已废弃：所有流程不再使用 /formmode/test"
        description="新流程必须先发布，再从「新建流程 / 已发布流程」发起。本页仅支持查看和清理旧入口产生的历史测试记录，不再发起新的测试实例、自动测试或一键测试。"
      />

      <Card
        size="small"
        title={`历史测试记录（只读）${defId ? ` · 流程 ${defId}` : ' · 全部流程'}`}
        style={{ marginBottom: 12 }}
        extra={
          <Space>
            <Input.Search
              allowClear
              placeholder="搜索流程 / 测试人"
              style={{ width: 220 }}
              onSearch={setKeyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Popconfirm
              title="确认清理全部历史测试数据？"
              description="将删除历史测试实例、待办、日志、快照，并卸载遗留测试部署，不可恢复。"
              okText="确认清理"
              cancelText="取消"
              onConfirm={cleanupHistoryData}
            >
              <Button danger>清理历史测试数据</Button>
            </Popconfirm>
          </Space>
        }
      >
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={visibleHistory}
          columns={columns}
          pagination={{ defaultPageSize: 10, showSizeChanger: true, size: 'small' }}
          locale={{ emptyText: '暂无历史测试记录（旧测试入口已废弃）' }}
        />
      </Card>

      <Modal
        title={logView?.title}
        open={!!logView}
        onCancel={() => setLogView(null)}
        footer={null}
        width={760}
      >
        <pre style={{ maxHeight: 460, overflow: 'auto', margin: 0, fontSize: 12 }}>
          {logView?.content}
        </pre>
      </Modal>
    </div>
  );
};

export default WorkflowTestPage;
