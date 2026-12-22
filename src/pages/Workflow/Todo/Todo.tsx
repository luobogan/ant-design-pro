import { useModel } from '@umijs/max';
import { PageContainer } from '@ant-design/pro-components';
import StandardTable from '@/components/StandardTable';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Badge, Button, Input, Modal, Popconfirm, Radio, Space, Tag, message } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { usePageButtons } from '@/hooks/usePageButtons';
import { useVisibilityRefresh } from '@/hooks/useVisibilityRefresh';
import { PermissionButton } from '@/components/PermissionButton';
import { PersonOrgField } from '@/components/FormMode/PersonOrgPicker';
import { useUserNames } from '@/components/FormMode/useUserNames';
import { listTodoPage, fetchTaskPage, forwardTask, addSignTask, urgeTask, deleteDraft, batchApproveTasks } from '@/services/workflow';
import type { WfTaskItem } from '@/services/workflow';

/** 任务状态：0待办 2已办 4办结 6自动提交 7协办 8抄送 11传阅 */
const TASK_STATUS: Record<number, { text: string; color: string }> = {
  0: { text: '待办', color: 'processing' },
  2: { text: '已办', color: 'default' },
  4: { text: '办结', color: 'success' },
  6: { text: '自动提交', color: 'cyan' },
  7: { text: '协办', color: 'blue' },
  8: { text: '抄送', color: 'purple' },
  11: { text: '传阅', color: 'geekblue' },
};

const URGENCY: Record<number, { text: string; color: string }> = {
  0: { text: '普通', color: 'default' },
  1: { text: '重要', color: 'orange' },
  2: { text: '紧急', color: 'red' },
};

/**
 * 待办事宜：当前登录人待办任务列表。
 * 「办理」新标签打开统一办理入口（/workflow/create/start?mode=instance）；转办/加签走弹窗选人；催办一步到位。
 */
const TodoList: React.FC = () => {
  const { initialState } = useModel('@@initialState');
  const userId = initialState?.currentUser?.userid;
  const { buttons } = usePageButtons('workflow_todo');
  const actionRef = useRef< | undefined>(undefined);
  // 切回本标签时补拉列表（纯前端 L1，不改后端、不引入 WS）
  useVisibilityRefresh(actionRef);
  const [modal, setModal] = useState<{ type: 'forward' | 'sign'; record?: WfTaskItem; assignee?: any; addSignType?: number } | null>(null);
  /** 待办列表的发起人 ID：由 request 回调收集，useUserNames 按需解析姓名（不再全量加载人员） */
  const [starterIds, setStarterIds] = useState<string[]>([]);
  const userMap = useUserNames(starterIds);
  /** 批量审批：选择集 + 意见 */
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchOpinion, setBatchOpinion] = useState('');

  /** 用户ID → 姓名（字典缺失时回退原 ID，避免信息丢失） */
  const resolveUserName = (id?: string | number) => (id ? userMap[String(id)] || String(id) : '-');

  useEffect(() => {
    console.log('待办页按钮权限:', buttons);
  }, [buttons]);

  /** 打开办理承载页：统一入口 /workflow/create/start?defId=&mode=instance&instanceId=（独立 layout，靠 URL 定位实例与节点） */
  const openApproval = (record: WfTaskItem) => {
    // 草稿任务（实例 status=5）：点击进入发起页续填（prod 模式，按草稿实例预填并原地提交），而非办理页
    if (record.instStatus === 5) {
      const url = `/workflow/create/start?defId=${record.defId}&instanceId=${record.instId}&dataId=${record.dataId}`;
      window.open(url, '_blank');
      return;
    }
    const url = `/workflow/create/start?defId=${record.defId}&mode=instance&instanceId=${record.instId}${record.nodeKey ? `&nodeKey=${record.nodeKey}` : ''}`;
    window.open(url, '_blank');
  };

  const handleDeleteDraft = async (record: WfTaskItem) => {
    try {
      // 19 位雪花 ID 必须按字符串传，避免 Number() 丢精度导致后端查不到实例
      await deleteDraft(String(record.instId));
      message.success('草稿已删除');
      actionRef.current?.reload();
    } catch (e: any) {
      message.error(e?.msg || '删除失败');
    }
  };

  const handleUrge = async (record: WfTaskItem) => {
    try {
      await urgeTask(Number(record.id), {});
      message.success('已催办');
    } catch (e: any) {
      message.error(e?.msg || '催办失败');
    }
  };

  const handleModalOk = async () => {
    if (!modal?.record) return;
    if (!modal.assignee) return message.warning('请选择人员');
    try {
      if (modal.type === 'forward') {
        await forwardTask(Number(modal.record.id), { assignee: Number(modal.assignee) });
        message.success('已转办');
      } else {
        await addSignTask(Number(modal.record.id), { assignee: Number(modal.assignee), addSignType: modal.addSignType || 0 });
        message.success('已加签');
      }
      setModal(null);
      actionRef.current?.reload();
    } catch (e: any) {
      message.error(e?.msg || '操作失败');
    }
  };

  const handleBatchApprove = async () => {
    if (!selectedRowKeys.length) return;
    try {
      const r: any = await batchApproveTasks(selectedRowKeys.map(String), { opinion: batchOpinion });
      const api = r?.data && typeof r.data === 'object' && 'code' in r.data ? r.data : r;
      if (api?.success === false || (api?.code && api.code !== 200)) {
        message.error(api?.msg || '批量审批失败');
        return;
      }
      const data = api?.data || {};
      message.info(`批量审批完成：成功 ${data.succeeded ?? 0} 条，失败 ${data.failed ?? 0} 条`);
      setBatchOpen(false);
      setBatchOpinion('');
      setSelectedRowKeys([]);
      actionRef.current?.reload();
    } catch (e: any) {
      message.error(e?.msg || '批量审批失败');
    }
  };

  const columns: ProColumnsCompat[] = [
    {
      title: '流程标题',
      dataIndex: 'title',
      ellipsis: true,
      render: (_, r) => <a onClick={() => openApproval(r)}>{r.title || '-'}</a>,
    },
    { title: '流程名称', dataIndex: 'defName', ellipsis: true, hideInSearch: true },
    { title: '当前节点', dataIndex: 'nodeName', hideInSearch: true },
    {
      title: '任务类型',
      dataIndex: 'taskType',
      hideInSearch: true,
      render: (_, r) => r.taskType === 8
        ? <Tag color="purple">征询回复</Tag>
        : <span style={{ color: '#999' }}>普通</span>,
    },
    { title: '发起人', dataIndex: 'starter', hideInSearch: true, render: (_, r) => resolveUserName(r.starter) },
    {
      title: '紧急程度',
      dataIndex: 'urgency',
      hideInSearch: true,
      render: (_, r) => {
        const u = URGENCY[r.urgency || 0] || URGENCY[0];
        return <Tag color={u.color}>{u.text}</Tag>;
      },
    },
    { title: '到达时间', dataIndex: 'receiveTime', valueType: 'dateTime', hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'status',
      valueType: 'select',
      valueEnum: Object.fromEntries(
        Object.entries(TASK_STATUS).map(([k, v]) => [k, { text: v.text }]),
      ),
      render: (_, r) => {
        if (r.instStatus === 5) {
          return <Badge status="warning" text="草稿" />;
        }
        const s = TASK_STATUS[r.status || 0] || { text: '未知', color: 'default' };
        return <Badge status={s.color as any} text={s.text} />;
      },
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      render: (_, record) => [
        <a key="handle" onClick={() => openApproval(record)}>
          {record.instStatus === 5 ? '继续填写' : '办理'}
        </a>,
        record.instStatus === 5 && (
          <Popconfirm key="del" title="确认删除该草稿？" onConfirm={() => handleDeleteDraft(record)}>
            <a style={{ color: '#ff4d4f' }}>删除</a>
          </Popconfirm>
        ),
        record.instStatus !== 5 && (
          <PermissionButton
            key="forward"
            hasPermission={buttons.some((b: any) => b.code === 'workflow_todo_forward')}
          >
            <a onClick={() => setModal({ type: 'forward', record })}>转办</a>
          </PermissionButton>
        ),
        record.instStatus !== 5 && (
          <PermissionButton
            key="sign"
            hasPermission={buttons.some((b: any) => b.code === 'workflow_todo_sign')}
          >
            <a onClick={() => setModal({ type: 'sign', record })}>加签</a>
          </PermissionButton>
        ),
        record.instStatus !== 5 && (
          <a key="urge" onClick={() => handleUrge(record)}>
            催办
          </a>
        ),
      ].filter(Boolean),
    },
  ];

  return (
    <PageContainer
      header={{ title: '待办事宜', subTitle: userId ? `当前处理人：${userId}` : undefined }}
    >
      <Space style={{ marginBottom: 8 }}>
        <Button type="primary" disabled={!selectedRowKeys.length} onClick={() => setBatchOpen(true)}>
          批量同意
        </Button>
        <span style={{ color: 'var(--th-text-tertiary, #999)' }}>已选择 {selectedRowKeys.length} 条</span>
      </Space>
      <StandardTable<WfTaskItem>
        actionRef={actionRef}
        rowKey={(r) => r.id || `${r.instId}-${r.nodeKey}`}
        rowSelection={{
          selectedRowKeys,
          onChange: (keys) => setSelectedRowKeys(keys),
          getCheckboxProps: (r) => ({ disabled: r.instStatus === 5 }),
        }}
        columns={columns}
        scroll={{ x: 1100 }}
        search={{ labelWidth: 'auto' }}
        pagination={{ defaultPageSize: 20 }}
        request={async (params) => {
          // 服务端真分页：筛选条件（标题/状态）下推 SQL，前端不再内存 filter
          const result = await fetchTaskPage(listTodoPage, {
            current: params.current,
            pageSize: params.pageSize,
            title: params.title as string | undefined,
            status: params.status as number | undefined,
          });
          // 仅解析当前页的发起人，避免全量姓名反查
          setStarterIds(result.data.map((i) => i.starter).filter(Boolean) as string[]);
          return result;
        }}
        options={{ reload: true, density: true, setting: true }}
      />

      <Modal
        title={modal?.type === 'sign' ? '加签' : '转办'}
        open={!!modal}
        onOk={handleModalOk}
        onCancel={() => setModal(null)}
        destroyOnHidden
      >
        {modal?.type === 'sign' && (
          <Space style={{ marginBottom: 12 }}>
            <span>加签方式：</span>
            <Radio.Group
              value={modal.addSignType || 0}
              onChange={(e) => setModal((m) => ({ ...(m as any), addSignType: e.target.value }))}
            >
              <Radio value={0}>前加签</Radio>
              <Radio value={1}>后加签</Radio>
            </Radio.Group>
          </Space>
        )}
        <div style={{ marginTop: 8 }}>
          <span style={{ display: 'block', marginBottom: 6 }}>选择人员</span>
          <PersonOrgField
            browserType={1}
            multiple={false}
            value={modal?.assignee}
            onChange={(v: any) => setModal((m) => ({ ...(m as any), assignee: v || undefined }))}
            placeholder="请选择人员"
          />
        </div>
      </Modal>

      <Modal
        title="批量同意"
        open={batchOpen}
        onOk={handleBatchApprove}
        onCancel={() => setBatchOpen(false)}
        destroyOnHidden
      >
        <div style={{ marginBottom: 8 }}>将对已选择的 {selectedRowKeys.length} 条待办逐条执行同意。</div>
        <Input.TextArea
          rows={4}
          placeholder="请输入审批意见（可选）"
          value={batchOpinion}
          onChange={(e) => setBatchOpinion(e.target.value)}
        />
      </Modal>
    </PageContainer>
  );
};

export default TodoList;
