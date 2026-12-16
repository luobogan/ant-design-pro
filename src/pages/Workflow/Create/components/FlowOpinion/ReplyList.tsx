import React, { useState } from 'react';
import { Button, Space, Tag } from 'antd';
import { LikeOutlined, MessageOutlined, PushpinOutlined, StarOutlined } from '@ant-design/icons';
import { buildDownloadUrl } from '@/services/file';
import SafeRichTextView from './SafeRichTextView';
import { ReactionKind, replyPageKey, ReplyPageState, ReplyTarget } from './types';

interface ReplyListProps {
  logUuid?: string;
  expanded?: boolean;
  page?: ReplyPageState;
  onLoadMore?: (logUuid: string, parentReplyId?: number, current: number) => void;
  onReply?: (target: ReplyTarget) => void;
  reactionState?: (item: any, kind: ReactionKind) => boolean;
  doReaction?: (item: any, kind: ReactionKind) => void;
  parentReplyId?: number;
  level?: number;
  pages?: Record<string, ReplyPageState>;
}

const ReplyList: React.FC<ReplyListProps> = ({
  logUuid,
  expanded,
  page,
  onLoadMore,
  onReply,
  reactionState,
  doReaction,
  parentReplyId,
  level = 0,
  pages = {},
}) => {
  const [expandedChildren, setExpandedChildren] = useState<Record<string, boolean>>({});
  if (!logUuid || !expanded) return null;
  const records = page?.records || [];

  const childPage = (replyId: number) => pages[replyPageKey(logUuid, replyId)];

  const toggleChild = (reply: any) => {
    const next = !expandedChildren[reply.id];
    setExpandedChildren((prev) => ({ ...prev, [reply.id]: next }));
    if (next && !childPage(reply.id)) onLoadMore?.(logUuid, reply.id, 1);
  };

  return (
    <div className="wf-opinion-replies" style={level ? { marginLeft: 16, borderLeft: '1px solid #eee', paddingLeft: 10 } : undefined}>
      {records.length === 0 ? (
        <div style={{ color: 'var(--th-text-quaternary, #999)', fontSize: 12 }}>暂无交流内容</div>
      ) : (
        records.map((reply) => (
          <div className="wf-opinion-reply" key={reply.id}>
            <Space size={6} wrap>
              <span style={{ fontWeight: 600, fontSize: 12 }}>{reply.operatorName}</span>
              {reply.replyType === 'forward' ? <Tag color="blue">转发</Tag> : null}
              {reply.replyType === 'quote' ? <Tag color="purple">引用</Tag> : null}
              {reply.isPinned ? <Tag color="gold">置顶</Tag> : null}
              <span style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12 }}>{reply.operateTime}</span>
            </Space>
            <div style={{ fontSize: 12, marginTop: 2 }}>
              <SafeRichTextView html={reply.content} />
            </div>
            {reply.quoteUuid ? (
              <div style={{ fontSize: 12, color: '#999' }}>引用意见：{reply.quoteUuid}</div>
            ) : null}
            {reply.atUserIds?.length || reply.forwardUserIds?.length ? (
              <div style={{ fontSize: 12, color: '#999' }}>
                {reply.atUserIds?.length ? `提醒 ${reply.atUserIds.length} 人` : ''}
                {reply.forwardUserIds?.length ? ` 转发 ${reply.forwardUserIds.length} 人` : ''}
              </div>
            ) : null}
            {reply.attachmentIds?.length ? (
              <div style={{ fontSize: 12, marginTop: 2 }}>
                {reply.attachmentIds.map((id: any) => (
                  <a key={String(id)} href={buildDownloadUrl(id)} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>
                    附件 {String(id)}
                  </a>
                ))}
              </div>
            ) : null}
            <Space size={0} wrap>
              <Button type="link" size="small" icon={<MessageOutlined />} onClick={() => onReply?.({
                logUuid,
                mode: 'reply',
                parentReplyId: reply.id,
              })}>
                回复
              </Button>
              <Button type="link" size="small" onClick={() => toggleChild(reply)}>
                楼层（{reply.replyCount || 0}）
              </Button>
              <Button type="link" size="small" icon={<LikeOutlined />} onClick={() => doReaction?.(reply, 'like')}>
                {reactionState?.(reply, 'like') ? '已赞' : '赞'}
              </Button>
              <Button type="link" size="small" icon={<StarOutlined />} onClick={() => doReaction?.(reply, 'collect')}>
                {reactionState?.(reply, 'collect') ? '已收藏' : '收藏'}
              </Button>
              <Button type="link" size="small" icon={<PushpinOutlined />} onClick={() => doReaction?.(reply, 'pin')}>
                {reactionState?.(reply, 'pin') ? '已置顶' : '置顶'}
              </Button>
            </Space>
            <ReplyList
              logUuid={logUuid}
              expanded={Boolean(expandedChildren[reply.id])}
              page={childPage(reply.id)}
              pages={pages}
              parentReplyId={reply.id}
              level={level + 1}
              onLoadMore={onLoadMore}
              onReply={onReply}
              reactionState={reactionState}
              doReaction={doReaction}
            />
          </div>
        ))
      )}
      {page && page.records.length < page.total ? (
        <Button type="link" size="small" onClick={() => onLoadMore?.(logUuid, parentReplyId, (page.current || 1) + 1)}>
          加载更多（已显示 {page.records.length} / {page.total}）
        </Button>
      ) : null}
    </div>
  );
};

export default React.memo(ReplyList);
