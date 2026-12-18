import React, { useEffect, useMemo, useState } from 'react';
import { App, Modal, Space, Table, Tag } from 'antd';
import { retractCirculate } from '@/services/workflow';

export interface CirculateRetractModalProps {
  open: boolean;
  instanceId?: string;
  batches: any[];
  onClose: () => void;
  /** 收回成功后的回调（刷新可收回列表 / 日志 / 页面） */
  onSuccess?: () => void;
}

/**
 * 「可收回的转发操作」弹窗（对齐 E9 wf-forwardback）。
 *
 * <p>按抄送批次展示：转发人 / 接收人（含已读·未读标记与阅读时间）/ 转发时间，
 * 行首 checkbox 多选；节点设置「接收人已读后不可收回」时该行置灰并给出原因。
 * 未勾选点确定给警告；勾选后二次确认「您确定要收回选中的转发操作吗？」。</p>
 */
const CirculateRetractModal: React.FC<CirculateRetractModalProps> = ({
  open,
  instanceId,
  batches,
  onClose,
  onSuccess,
}) => {
  const { message, modal } = App.useApp();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) setSelectedKeys([]);
  }, [open]);

  const rows = useMemo(() => (Array.isArray(batches) ? batches : []), [batches]);

  const doRetract = async () => {
    if (!instanceId || selectedKeys.length === 0) return;
    setSubmitting(true);
    try {
      const res: any = await retractCirculate({
        instanceId: String(instanceId),
        batchIds: selectedKeys,
      });
      if (res?.success === false) {
        message.error(res?.msg || '收回失败');
        return;
      }
      message.success('已收回抄送');
      setSelectedKeys([]);
      onSuccess?.();
      onClose();
    } catch (e: any) {
      message.error(e?.msg || e?.message || '收回失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOk = () => {
    if (selectedKeys.length === 0) {
      message.warning('请选择要收回的转发操作');
      return;
    }
    modal.confirm({
      title: '确认收回',
      content: '您确定要收回选中的转发操作吗？',
      okText: '确定',
      cancelText: '取消',
      onOk: () => doRetract(),
    });
  };

  const columns: any[] = [
    {
      title: '转发人',
      dataIndex: 'operatorName',
      width: 120,
      ellipsis: true,
      render: (v: string, r: any) => (
        <span>
          {v || r.operatorId || '-'}
          {r.nodeName ? (
            <div style={{ fontSize: 12, color: 'var(--th-text-tertiary, #999)' }}>{r.nodeName}</div>
          ) : null}
        </span>
      ),
    },
    {
      title: '接收人',
      dataIndex: 'recipients',
      render: (list: any[], r: any) => {
        const arr = Array.isArray(list) ? list : [];
        return (
          <Space size={[4, 4]} wrap>
            {arr.map((rc: any) => (
              <Tag
                key={String(rc.assignee)}
                color={rc.read ? 'orange' : 'default'}
                style={{ marginInlineEnd: 0 }}
              >
                {rc.assigneeName || rc.assignee}
                {rc.read ? `（已读${rc.viewTime ? ` ${rc.viewTime}` : ''}）` : '（未读）'}
              </Tag>
            ))}
            {!r.retractable && r.reason ? (
              <div style={{ width: '100%', fontSize: 12, color: '#d4380d' }}>{r.reason}</div>
            ) : null}
          </Space>
        );
      },
    },
    {
      title: '转发时间',
      dataIndex: 'operateTime',
      width: 170,
      render: (v: string) => v || '-',
    },
  ];

  return (
    <Modal
      title="可收回的转发操作"
      open={open}
      width={860}
      okText="确定"
      cancelText="取消"
      confirmLoading={submitting}
      onOk={handleOk}
      onCancel={onClose}
      destroyOnHidden
    >
      <Table
        size="small"
        rowKey="batchId"
        dataSource={rows}
        columns={columns}
        pagination={false}
        scroll={{ y: 320 }}
        locale={{ emptyText: '暂无可收回的转发操作' }}
        rowSelection={{
          selectedRowKeys: selectedKeys,
          onChange: (keys) => setSelectedKeys(keys.map(String)),
          getCheckboxProps: (record: any) => ({
            disabled: record.retractable === false,
          }),
        }}
      />
      <div style={{ fontSize: 12, color: 'var(--th-text-tertiary, #999)', marginTop: 8 }}>
        收回后，该批接收人的抄送条目将从「已办」中移除，且不能再打开查看；原抄送记录保留，并追加一条「抄送收回」日志。
      </div>
    </Modal>
  );
};

export default CirculateRetractModal;
