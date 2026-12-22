import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageContainer } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Alert, Badge, Button, Form, Input, Modal, Tabs, Tooltip, message } from 'antd';
import { StarFilled, StarOutlined } from '@ant-design/icons';
import StandardTable from '@/components/StandardTable';
import { superviseApi } from '@/services/workflow';
import type { SuperviseItem } from '@/services/workflow';

/**
 * 流程督办中心（对应 E9 {@code /workflow/supervise} + {@code RequestSuperviseAction}）。
 *
 * <p><b>与公文督办的区分</b>：E9 的「流程督办」完全由路径设置中的「督办者设置」自动生成，
 * <b>不能</b>人工为某条实例手工发起，也<b>没有</b>办理期限（时限属独立的节点超时设置）；
 * 因此本页面<b>没有</b>「发起督办」入口，也不需要填写实例 ID。</p>
 *
 * <p><b>页签</b>（对齐 E9 GetTreeCmd）：全部 / 未督办 / 已督办 / 我的关注。
 * 「我的关注」= 我作为督办人的记录中，被我标记关注的那些（E9 tabid=3 + workflow_attention）。</p>
 *
 * <p><b>「督办」动作</b>：以督办人身份代替当前处理人推进流程
 * （E9 {@code DoSuperviseCmd} 走 {@code flowNextNode}），成功后该条记录标记为已督办。</p>
 */

/** 页签 → 后端 superviseType */
const TAB_TYPE: Record<string, number> = {
  all: 0,
  todo: 1,
  done: 2,
  attention: 3,
};

const Supervise: React.FC = () => {
  const actionRef = useRef< | undefined>(undefined);
  const [activeTab, setActiveTab] = useState<string>('todo');
  const [count, setCount] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  // 督办 / 催办 弹窗
  const [action, setAction] = useState<'do' | 'remind' | null>(null);
  const [current, setCurrent] = useState<SuperviseItem | null>(null);
  const [form] = Form.useForm();

  const reloadCount = useCallback(async () => {
    try {
      const res: any = await superviseApi.count();
      setCount(Number(res?.data ?? 0));
    } catch {
      /* 角标失败忽略 */
    }
  }, []);

  // ⚠️ 角标必须在挂载时加载：此前只在「督办/催办」成功后刷新，
  // 导致「未督办（N）」初始恒为 0，与列表实际条数不一致。
  useEffect(() => {
    reloadCount();
  }, [reloadCount]);

  const openAction = (kind: 'do' | 'remind', row: SuperviseItem) => {
    setAction(kind);
    setCurrent(row);
    form.resetFields();
  };

  const submitAction = async () => {
    if (!current || !action) return;
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (action === 'do') {
        await superviseApi.doSupervise(current.id, values.opinion);
        message.success('已督办：流程已代替当前处理人推进');
      } else {
        await superviseApi.remind(current.id, values.opinion);
        message.success('已发送催办提醒');
      }
      setAction(null);
      actionRef.current?.reload();
      reloadCount();
    } catch (e: any) {
      message.error(e?.msg || e?.message || '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const columns: ProColumnsCompat[] = [
    {
      title: '流程标题',
      dataIndex: 'title',
      ellipsis: true,
      render: (_, r) =>
        r.title ? (
          <a
            onClick={() =>
              window.open(
                `/workflow/create/start?defId=${r.defId}&mode=instance&instanceId=${r.instanceId}`,
                '_blank',
              )
            }
          >
            {r.title}
          </a>
        ) : (
          '-'
        ),
    },
    { title: '所属路径', dataIndex: 'defName', ellipsis: true, hideInSearch: true },
    { title: '创建人', dataIndex: 'starterName', hideInSearch: true },
    { title: '创建时间', dataIndex: 'createTime', hideInSearch: true },
    { title: '当前节点', dataIndex: 'currentNodeName', hideInSearch: true },
    {
      title: '未操作者',
      dataIndex: 'unoperatorNames',
      hideInSearch: true,
      ellipsis: true,
      render: (_, r) => r.unoperatorNames || <span style={{ color: '#999' }}>-</span>,
    },
    { title: '督办人', dataIndex: 'supervisorName', hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'supervised',
      hideInSearch: true,
      render: (_, r) =>
        r.supervised ? (
          <Badge status="success" text="已督办" />
        ) : (
          <Badge status="warning" text="未督办" />
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      render: (_, record) => {
        if (record.supervised) {
          return [<span key="done" style={{ color: '#999' }}>已督办</span>];
        }
        return [
          <a key="do" onClick={() => openAction('do', record)}>
            督办
          </a>,
          <a key="remind" onClick={() => openAction('remind', record)}>
            催办提醒
          </a>,
          <Tooltip key="attention" title={record.attended ? '取消关注' : '关注（我的关注页签）'}>
            <Button
              type="link"
              size="small"
              icon={record.attended ? <StarFilled /> : <StarOutlined />}
              onClick={async () => {
                try {
                  const res: any = await superviseApi.toggleAttention(record.instanceId);
                  message.success(res?.data ? '已关注' : '已取消关注');
                  actionRef.current?.reload();
                } catch (e: any) {
                  message.error(e?.msg || e?.message || '操作失败');
                }
              }}
            />
          </Tooltip>,
        ];
      },
    },
  ];

  return (
    <PageContainer header={{ title: '流程督办' }}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="督办人由流程的「督办者设置」自动产生"
        description="在流程设计器 → 高级设置 → 督办设置 中配置督办者后，流程每推进一步都会重算一次督办人，并自动出现在这里；无需手工填写实例。"
      />
      <Tabs
        activeKey={activeTab}
        onChange={(k) => {
          setActiveTab(k);
          actionRef.current?.reload();
          // 页签切换时同步刷新「未督办」角标（督办完成后数量会变）
          reloadCount();
        }}
        items={[
          { key: 'all', label: '全部' },
          { key: 'todo', label: `未督办（${count}）` },
          { key: 'done', label: '已督办' },
          { key: 'attention', label: '我的关注' },
        ]}
      />
      <StandardTable<SuperviseItem>
        key={activeTab}
        actionRef={actionRef}
        rowKey="id"
        columns={columns}
        scroll={{ x: 1200 }}
        search={{ labelWidth: 'auto' }}
        pagination={{ defaultPageSize: 20 }}
        request={async (params) => {
          try {
            const res: any = await superviseApi.list({
              superviseType: TAB_TYPE[activeTab] ?? 0,
              title: params.title as string | undefined,
              current: params.current,
              size: params.pageSize,
            });
            const page: any = res?.data || {};
            const list: SuperviseItem[] = Array.isArray(page) ? page : page.records || [];
            return {
              data: list,
              total: Array.isArray(page) ? list.length : page.total || 0,
              success: true,
            };
          } catch (e: any) {
            message.error(e?.msg || e?.message || '加载督办列表失败');
            return { data: [], total: 0, success: false };
          }
        }}
      />

      <Modal
        title={action === 'do' ? '督办' : '催办提醒'}
        open={action !== null}
        onOk={submitAction}
        onCancel={() => setAction(null)}
        confirmLoading={submitting}
        okText={action === 'do' ? '确认督办' : '发送提醒'}
        cancelText="取消"
        destroyOnHidden
      >
        <Alert
          type={action === 'do' ? 'warning' : 'info'}
          showIcon
          style={{ marginBottom: 12 }}
          message={
            action === 'do'
              ? '督办将以督办人身份代替当前处理人推进流程，流程会前进到下一节点。'
              : '催办提醒会向被督办人（流程发起人）推送一条消息。'
          }
        />
        <Form form={form} layout="vertical">
          <Form.Item name="opinion" label={action === 'do' ? '督办意见' : '提醒内容'}>
            <Input.TextArea rows={3} placeholder="选填，将记录到流转意见 / 消息中心" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default Supervise;
