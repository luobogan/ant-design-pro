import React, { useEffect, useMemo, useState } from 'react';
import { Empty, Spin } from 'antd';
import { getTask } from '@/services/workflow';
import { pickPayload } from '@/utils/utils';
import StartFlow from '@/pages/Workflow/Create/Start';

/**
 * 生产办理页（路由 `/formmode/approval/ApprovalPage`）
 *
 * <p>本页是**纯路由薄壳**：只解析 URL（instanceId / taskId）→ 若只有 taskId 则反查出
 * instanceId 与 nodeKey → 渲染 {@link StartFlow} 的 instance 态。</p>
 *
 * <p>排版 / 操作菜单 / 退回选节点 / 传阅 / 自定义操作 / 附件 / 意见必填 / 意见显示范围 /
 * 过期复检 / 提交前服务端复核 / 自动关页等**全部**由 StartFlow → InstanceFlow 单一实现提供，
 * 与 `/workflow/create/start?...&mode=instance` 完全同一套界面与行为，不再两处维护。</p>
 *
 * <p>taskId 必须透传：会签 / 并行下同一节点有多条待办，反查出的 nodeKey 只用于渲染，
 * 办理动作仍由 taskId 锚定到具体那条待办。</p>
 */
const ApprovalPage: React.FC = () => {
  const params = useMemo(() => {
    const sp = new URLSearchParams(window.location.search);
    return { instanceId: sp.get('instanceId'), taskId: sp.get('taskId') };
  }, []);
  const instanceId = params.instanceId;
  const taskId = params.taskId;

  /** 只有 taskId 时（消息中心 / 浮窗链接）反查实例ID与节点Key；两者都来自同一份 WfTaskVO */
  const [resolved, setResolved] = useState<{ instId?: string; nodeKey?: string } | null>(null);
  const [loading, setLoading] = useState(!!taskId && !instanceId);

  useEffect(() => {
    if (instanceId || !taskId) {
      setLoading(false);
      return;
    }
    let alive = true;
    (async () => {
      try {
        // getTask 含记录级鉴权，仅本人/管理员可见；同时兼容 bizTaskId 与引擎 Task.getId()
        const t: any = pickPayload(await getTask(taskId));
        if (alive) {
          setResolved({
            instId: t?.instId != null ? String(t.instId) : undefined,
            nodeKey: t?.nodeKey || undefined,
          });
        }
      } catch {
        /* 无权限 / 任务不存在：保持空，下方统一提示 */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [instanceId, taskId]);

  const effectiveInstanceId = instanceId || resolved?.instId;

  if (!instanceId && !taskId) {
    return (
      <div style={{ padding: 48 }}>
        <Empty description="缺少流程实例参数（instanceId 或 taskId）" />
      </div>
    );
  }
  if (loading) {
    return (
      <div style={{ padding: 48, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }
  if (!effectiveInstanceId) {
    return (
      <div style={{ padding: 48 }}>
        <Empty description="任务不存在或无权访问（可能该流程已办结）" />
      </div>
    );
  }

  return (
    <StartFlow
      mode="instance"
      instanceId={String(effectiveInstanceId)}
      taskId={taskId || undefined}
      nodeKey={resolved?.nodeKey}
    />
  );
};

export default ApprovalPage;
