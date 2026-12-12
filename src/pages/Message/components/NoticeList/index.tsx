import { Alert, Button, Empty, Input, Modal, Space, Spin, Tabs, Tag, message, theme } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { onNewMessage } from '@/utils/messageSocket';
import {
  auditCustomAction, consultReplyTask, consultRetractTask, getConsultStatus, getCustomActionDetail, WfCustomAction,
} from '@/services/workflow';
import { pickPayload } from '@/utils/utils';
import type { MessageVO, SessionVO } from '../../data';
import { getMessages, markMessageRead } from '../../service';

/** 每页通知数量 */
const PAGE_SIZE = 20;

type NoticeListProps = {
  /** 流程通知会话（type=3，每人一条；尚未收到过通知时为 undefined） */
  session?: SessionVO;
  /** 点击卡片跳转业务页：WF_TASK→审批页 / WF_INSTANCE→实例页 */
  onJump: (type: string, id: string) => void;
};

/**
 * 流程通知列表（消息中心 §10.6 规则 3）：
 *
 * <p>通知以「卡片列表」呈现，不进聊天气泡流。数据来源 = 用户的系统通知会话
 * （type=3）消息流，按时间倒序取页（desc=true，首页即最新一页）；
 * WS 推来的新通知实时插到顶部（按消息 id 去重，不重拉列表）。</p>
 */
export default function NoticeList({ session, onJump }: NoticeListProps) {
  const { token } = theme.useToken();
  const [items, setItems] = useState<MessageVO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageRef = useRef(1);
  const listRef = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditAction, setAuditAction] = useState<WfCustomAction | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditRemark, setAuditRemark] = useState('');
  /** 征询回复弹窗（消息中心快捷操作：被征询人直接回复，不跳办理页） */
  const [consultOpen, setConsultOpen] = useState(false);
  const [consultMsg, setConsultMsg] = useState<MessageVO | null>(null);
  const [consultOpinion, setConsultOpinion] = useState('');
  const [consultLoading, setConsultLoading] = useState(false);
  /** 征询对应的流程定位信息（实例/定义/节点），用于“查看流程表单” */
  const [consultCtx, setConsultCtx] = useState<any>(null);

  const sessionId = session?.id ? String(session.id) : undefined;

  /** 消息中心打开源码审核预览：雪花 ID 用字符串传，不能 Number() */
  const openAudit = (bizRefId: string) => {
    setAuditLoading(true);
    setAuditOpen(true);
    setAuditRemark('');
    getCustomActionDetail(bizRefId)
      .then((res: any) => {
        const detail = pickPayload(res) as WfCustomAction | null;
        setAuditAction(detail && typeof detail === 'object' ? detail : null);
      })
      .catch(() => setAuditAction(null))
      .finally(() => setAuditLoading(false));
  };

  const submitAudit = async (approve: boolean) => {
    if (!auditAction?.id) return;
    setAuditLoading(true);
    try {
      const res: any = await auditCustomAction(auditAction.id, approve, auditRemark.trim() || undefined);
      if (res?.success === false || (res?.code != null && res.code !== 200 && res.code !== 0)) {
        message.error(res?.msg || '审核失败');
        return;
      }
      message.success(approve ? '源码已通过并生效' : '源码已驳回');
      // 同 bizRefId 的通知卡片同步标记为已处理/已办结
      setItems((prev) =>
        prev.map((m) =>
          m.bizRefType === 'WF_ACTION_AUDIT' && String(m.bizRefId) === String(auditAction.id)
            ? { ...m, bizState: approve ? 1 : 2 }
            : m,
        ),
      );
      setAuditOpen(false);
      setAuditAction(null);
    } catch (e: any) {
      message.error(e?.response?.data?.msg || e?.data?.msg || e?.message || '审核失败');
    } finally {
      setAuditLoading(false);
    }
  };

  /** 打开征询回复弹窗（卡片点击/按钮共用） */
  const openConsult = (msg: MessageVO) => {
    setConsultMsg(msg);
    setConsultOpinion('');
    setConsultCtx(null);
    setConsultOpen(true);
    // 被征询人也要能看到流程（E9 流程提醒口径）：取实例/定义/节点，提供查看入口
    if (msg.bizRefId) {
      getConsultStatus(String(msg.bizRefId))
        .then((res: any) => setConsultCtx(pickPayload(res) || null))
        .catch(() => setConsultCtx(null));
    }
  };

  /** 征询回复：直接调后端，成功后把该通知标记为已处理 */
  const submitConsultReply = async () => {
    if (!consultMsg?.bizRefId) return;
    if (!consultOpinion.trim()) {
      message.warning('请填写征询回复意见');
      return;
    }
    setConsultLoading(true);
    try {
      const res: any = await consultReplyTask(String(consultMsg.bizRefId), { opinion: consultOpinion.trim() });
      if (res?.success === false) {
        message.error(res?.msg || '征询回复失败');
        return;
      }
      message.success('已回复征询');
      setItems((prev) => prev.map((m) =>
        String(m.id) === String(consultMsg.id) ? { ...m, bizState: 1 } : m));
      setConsultOpen(false);
      setConsultMsg(null);
    } catch (e: any) {
      message.error(e?.msg || e?.message || '征询回复失败');
    } finally {
      setConsultLoading(false);
    }
  };

  /** 征询收回（宿主办理人）：把该征询相关通知标记已处理 */
  const retractConsult = async (msg: MessageVO) => {
    if (!msg.bizRefId) return;
    setConsultLoading(true);
    try {
      const res: any = await consultRetractTask(String(msg.bizRefId));
      if (res?.success === false) {
        message.error(res?.msg || '征询收回失败');
        return;
      }
      message.success('已收回征询');
      setItems((prev) => prev.map((m) =>
        String(m.id) === String(msg.id) ? { ...m, bizState: 1 } : m));
    } catch (e: any) {
      message.error(e?.msg || e?.message || '征询收回失败');
    } finally {
      setConsultLoading(false);
    }
  };

  /** 滚动追加：desc=true 保证最新在最上，首页替换、后续页按 id 去重追加 */
  const loadPage = useCallback(
    (nextPage: number) => {
      if (!sessionId || inFlight.current) return;
      inFlight.current = true;
      if (nextPage === 1) setLoading(true);
      else setLoadingMore(true);
      getMessages(sessionId, { current: nextPage, pageSize: PAGE_SIZE, desc: true })
        .then((res) => {
          const data = (res as any)?.data;
          const records: MessageVO[] = data?.records ?? [];
          setTotal(Number(data?.total ?? 0));
          pageRef.current = nextPage;
          setItems((prev) => {
            if (nextPage === 1) return records;
            const seen = new Set(prev.map((m) => String(m.id)));
            return [...prev, ...records.filter((m) => !seen.has(String(m.id)))];
          });
        })
        .catch(() => {})
        .finally(() => {
          inFlight.current = false;
          setLoading(false);
          setLoadingMore(false);
        });
    },
    [sessionId],
  );

  // 切到流程通知 tab（或收到首条通知、会话首次出现）时加载最新一页
  useEffect(() => {
    setItems([]);
    setTotal(0);
    pageRef.current = 1;
    if (sessionId) loadPage(1);
  }, [sessionId, loadPage]);

  // WS 新通知实时插顶（id 去重，REST 兜底与推送竞态不重复）
  useEffect(() => {
    return onNewMessage((msg: any) => {
      if (!sessionId || String(msg?.sessionId) !== sessionId) return;
      setItems((prev) =>
        prev.some((m) => String(m.id) === String(msg?.id))
          ? prev
          : [msg as MessageVO, ...prev],
      );
      setTotal((t) => t + 1);
    });
  }, [sessionId]);

  const hasMore = () => items.length < total;

  /** 滚动到底加载更早的通知（保持倒序：最新在最上，旧的通知往下追加） */
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (
      !hasMore() ||
      loadingMore ||
      el.scrollHeight - el.scrollTop - el.clientHeight > 40
    ) {
      return;
    }
    loadPage(pageRef.current + 1);
  };

  if (!sessionId) {
    return (
      <div style={{ padding: 32 }}>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无流程通知"
        />
      </div>
    );
  }

  return (
    <>
      <style>{`
        .wf-notice-list-wrap,
        .wf-notice-list-wrap .ant-spin,
        .wf-notice-list-wrap .ant-spin-container {
          height: 100%;
          min-height: 0;
        }
      `}</style>
      <div className="wf-notice-list-wrap" style={{ height: '100%', minHeight: 0 }}>
        <Spin spinning={loading}>
          <div
            ref={listRef}
            style={{ height: '100%', overflowY: 'auto' }}
            onScroll={handleScroll}
          >
        {items.length === 0 && !loading ? (
          <div style={{ padding: 32 }}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无流程通知"
            />
          </div>
        ) : (
          items.map((msg) => {
            const isTodo = msg.bizRefType === 'WF_TASK'
              || msg.bizRefType === 'WF_CONSULT' || msg.bizRefType === 'WF_CONSULT_OWNER';
            const isAudit = msg.bizRefType === 'WF_ACTION_AUDIT';
            const isConsult = msg.bizRefType === 'WF_CONSULT';
            const isConsultOwner = msg.bizRefType === 'WF_CONSULT_OWNER';
            // 状态标签（§10.6 规则 3 + 二期 T9）：后端回写 bizState 后不再是永久"待办"
            const stateLabel = isAudit
              ? msg.bizState === 1
                ? '已通过'
                : msg.bizState === 2
                  ? '已驳回'
                  : '待审核'
              : isConsult
                ? msg.bizState === 1 ? '已回复' : '待回复'
                : isConsultOwner
                  ? msg.bizState === 1 ? '已处理' : '征询中'
                  : isTodo
                ? msg.bizState === 1
                  ? '已处理'
                  : '待办'
                : msg.bizState === 2
                  ? '已办结'
                  : '办结';
            const stateColor = isAudit
              ? msg.bizState
                ? 'default'
                : 'processing'
              : isTodo
                ? msg.bizState === 1
                  ? 'default'
                  : 'processing'
                : 'success';
            const unread = msg.read === false;
            return (
              <div
                key={String(msg.id)}
                onClick={() => {
                  // 点击即单条已读（幂等；铃铛红点经 /queue/unread 自动同步）
                  if (unread) {
                    setItems((prev) =>
                      prev.map((m) =>
                        String(m.id) === String(msg.id)
                          ? { ...m, read: true }
                          : m,
                      ),
                    );
                    markMessageRead(String(msg.id));
                  }
                  if (msg.bizRefType === 'WF_ACTION_AUDIT' && msg.bizRefId) {
                    openAudit(String(msg.bizRefId));
                  } else if (isConsult && msg.bizState !== 1 && msg.bizState !== 2) {
                    // 被征询人：点卡片直接打开回复弹窗（不跳办理页）
                    openConsult(msg);
                  } else if (msg.bizRefType === 'WF_CONSULT_OWNER') {
                    // 宿主：跳办理页查看征询状态（收回按钮单独提供）
                    onJump('WF_TASK', String(msg.bizRefId));
                  } else if (msg.bizRefType && msg.bizRefId) {
                    onJump(msg.bizRefType, msg.bizRefId);
                  }
                }}
                style={{
                  padding: '12px 16px',
                  borderBottom: `1px solid ${token.colorBorderSecondary}`,
                  cursor: msg.bizRefId ? 'pointer' : 'default',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = token.colorBgTextHover;
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 4,
                  }}
                >
                  <Tag color={stateColor} style={{ marginInlineEnd: 0 }}>
                    {stateLabel}
                  </Tag>
                  <span
                    style={{
                      color: token.colorTextTertiary,
                      fontSize: 12,
                      marginLeft: 'auto',
                    }}
                  >
                    {(msg.createTime ?? '').slice(5, 16)}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 14,
                    lineHeight: '20px',
                    fontWeight: unread ? 600 : 400,
                    minWidth: 0,
                    wordBreak: 'break-word',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {unread && (
                    <span
                      style={{
                        display: 'inline-block',
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: token.colorPrimary,
                        marginRight: 8,
                        verticalAlign: 'middle',
                      }}
                    />
                  )}
                  {msg.content}
                </div>
                {/* 征询快捷操作：被征询人回复 / 宿主收回。stopPropagation 避免触发整卡跳转 */}
                {(isConsult || isConsultOwner) && msg.bizState !== 1 && msg.bizState !== 2 && (
                  <div style={{ marginTop: 8, display: 'flex', gap: 8 }} onClick={(e) => e.stopPropagation()}>
                    {isConsult ? (
                      <Button size="small" type="primary" onClick={() => openConsult(msg)}>
                        回复征询
                      </Button>
                    ) : (
                      <Button size="small" danger loading={consultLoading} onClick={() => retractConsult(msg)}>
                        收回征询
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        {loadingMore && (
          <div style={{ textAlign: 'center', padding: 12 }}>
            <Spin size="small" />
          </div>
        )}
          </div>
        </Spin>
      </div>
      <Modal
        title="源码审核预览"
        open={auditOpen}
        onCancel={() => {
          setAuditOpen(false);
          setAuditAction(null);
        }}
        width={900}
        afterClose={() => setAuditAction(null)}
        footer={
          auditAction?.sourceStatus === 'PENDING' ? (
            <Space>
              <Button onClick={() => setAuditOpen(false)}>取消</Button>
              <Button danger loading={auditLoading} onClick={() => submitAudit(false)}>
                驳回
              </Button>
              <Button type="primary" loading={auditLoading} onClick={() => submitAudit(true)}>
                通过并生效
              </Button>
            </Space>
          ) : (
            <Button onClick={() => setAuditOpen(false)}>关闭</Button>
          )
        }
      >
        {auditAction ? (
          <>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={`${auditAction.actionName || ''}（${auditAction.actionKey || ''}）`}
              description={`类：${auditAction.className || ''}；版本：${auditAction.pendingSourceVersion ?? '-'}。通过后才编译热加载，驳回则保持原生效版本。`}
            />
            <Tabs
              items={[
                {
                  key: 'pending',
                  label: '待审核源码',
                  children: (
                    <pre
                      style={{
                        maxHeight: 420,
                        overflow: 'auto',
                        background: 'var(--th-fill-quaternary, #f6f8fa)',
                        border: '1px solid var(--th-border, #eee)',
                        borderRadius: 4,
                        padding: 12,
                        fontSize: 12,
                        lineHeight: '18px',
                      }}
                    >
                      {auditAction.pendingSourceCode || '（无待审核源码）'}
                    </pre>
                  ),
                },
                {
                  key: 'current',
                  label: '当前生效源码',
                  children: (
                    <pre
                      style={{
                        maxHeight: 420,
                        overflow: 'auto',
                        background: 'var(--th-fill-quaternary, #f6f8fa)',
                        border: '1px solid var(--th-border, #eee)',
                        borderRadius: 4,
                        padding: 12,
                        fontSize: 12,
                        lineHeight: '18px',
                      }}
                    >
                      {auditAction.sourceCode || '（使用工程 classpath 中的类）'}
                    </pre>
                  ),
                },
              ]}
            />
            {auditAction.sourceStatus === 'PENDING' ? (
              <Input.TextArea
                style={{ marginTop: 12 }}
                rows={2}
                placeholder="审核备注（可选，写入审计记录）"
                value={auditRemark}
                onChange={(e) => setAuditRemark(e.target.value)}
              />
            ) : (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 12 }}
                message={`该源码已审核：${auditAction.sourceStatus || '-'}`}
              />
            )}
          </>
        ) : (
          <div style={{ textAlign: 'center', padding: 24 }}>
            <Spin spinning={auditLoading}>
              <Empty description="未获取到源码详情" />
            </Spin>
          </div>
        )}
      </Modal>
      <Modal
        title="征询回复"
        open={consultOpen}
        onOk={submitConsultReply}
        onCancel={() => { setConsultOpen(false); setConsultMsg(null); }}
        confirmLoading={consultLoading}
        okText="提交回复"
        cancelText="取消"
        destroyOnHidden
      >
        {consultCtx && (
          <div style={{ marginBottom: 12 }}>
            <Alert
              type="info"
              showIcon
              message={consultCtx.title || '流程征询'}
              description={`节点：${consultCtx.nodeKey || '-'}；${consultCtx.consulting ? `待回复 ${consultCtx.pendingCount || 0} 人` : '征询已结束'}`}
            />
            {consultCtx.instanceId && consultCtx.defId && (
              <Button
                type="link"
                style={{ paddingLeft: 0 }}
                onClick={() => window.open(
                  `/workflow/create/start?defId=${consultCtx.defId}&mode=instance&instanceId=${consultCtx.instanceId}&nodeKey=${encodeURIComponent(consultCtx.nodeKey || '')}&consultId=${encodeURIComponent(String(consultMsg?.bizRefId || ''))}`,
                  '_blank',
                )}
              >
                查看流程表单
              </Button>
            )}
          </div>
        )}
        <div style={{ marginBottom: 8, color: token.colorTextTertiary, fontSize: 12 }}>
          {consultMsg?.content || '请填写对该流程的意见'}
        </div>
        <Input.TextArea
          rows={4}
          placeholder="请填写征询回复意见"
          value={consultOpinion}
          onChange={(e) => setConsultOpinion(e.target.value)}
          maxLength={2000}
          showCount
        />
      </Modal>
    </>
  );
}
