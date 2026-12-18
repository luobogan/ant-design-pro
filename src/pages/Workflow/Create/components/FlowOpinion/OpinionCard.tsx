import React, { useMemo } from 'react';
import { Avatar, Button, Space, Tag } from 'antd';
import { CommentOutlined, LikeOutlined, PushpinOutlined, StarOutlined } from '@ant-design/icons';
import SafeRichTextView from './SafeRichTextView';
import ResourceBar from './ResourceBar';
import ReplyList from './ReplyList';
import { LOCAL_ACTION, ReactionKind, ReplyPageState, rowKey } from './types';

interface OpinionCardProps {
  item: any;
  index: number;
  columns: number;
  userMap: Record<string, { name: string; desc?: string }>;
  resolveUserName: (id: string | number) => string;
  resolveHandlerNames: (ids?: string) => string;
  showField: (id: string) => boolean;
  showResource: (key: string) => boolean;
  showDesc?: Record<string, string>;
  expandedReceiver: boolean;
  onToggleReceiver: () => void;
  onSelectNode?: (nodeKey?: string) => void;
  onReply: () => void;
  onQuote: () => void;
  onForward: () => void;
  onToggleReplies: () => void;
  expandedReplies: boolean;
  replyPage?: ReplyPageState;
  replyPages: Record<string, ReplyPageState>;
  onLoadReplies: (logUuid: string, parentReplyId?: number, current?: number, append?: boolean) => void;
  onReplyTo: (logUuid: string, parentReplyId: number) => void;
  reactionState: (item: any, kind: ReactionKind) => boolean;
  doReaction: (item: any, kind: ReactionKind) => void;
  quoteMap?: Record<string, { opinion?: string; operatorName?: string }>;
}

const OpinionCard: React.FC<OpinionCardProps> = ({
  item,
  index,
  columns,
  userMap,
  resolveUserName,
  resolveHandlerNames,
  showField,
  showResource,
  showDesc,
  expandedReceiver,
  onToggleReceiver,
  onSelectNode,
  onReply,
  onQuote,
  onForward,
  onToggleReplies,
  expandedReplies,
  replyPage,
  replyPages,
  onLoadReplies,
  onReplyTo,
  reactionState,
  doReaction,
  quoteMap,
}) => {
  const key = rowKey(item, index);
  const who = item.operatorName?.trim()
    ? item.operatorName
    : String(item.operator) === '0'
      ? '系统'
      : resolveUserName(item.operator || '-');
  const desc = item.operatorDesc?.trim() || userMap[String(item.operator)]?.desc;
  const receivers = useMemo(
    () => String(item.receiverSnapshot || item.nextHandlerNames || resolveHandlerNames(item.nextHandlerIds) || '')
      .split(/[,，]/)
      .map((v) => v.trim())
      .filter(Boolean),
    [item.receiverSnapshot, item.nextHandlerNames, item.nextHandlerIds, resolveHandlerNames],
  );
  const shownReceivers = expandedReceiver ? receivers : receivers.slice(0, 6);
  const actionName = item.logTypeName || LOCAL_ACTION[String(item.logType)] || item.logType || '-';

  return (
    <div className="wf-opinion-card" role="listitem" key={key}>
      <div className="wf-opinion-head">
        <div className="wf-opinion-person">
          {showField('0') ? (
            <Avatar size={28} src={item.avatar || undefined}>{who.slice(0, 1)}</Avatar>
          ) : null}
          <div style={{ minWidth: 0 }}>
            <Space size={4} wrap>
              {showField('1') ? <span className="wf-opinion-name">{who}</span> : null}
              {item.agentName ? (
                <span className="wf-opinion-agent">
                  {item.agentName}
                  {item.originalUserName ? `->${item.originalUserName}` : ''}
                </span>
              ) : null}
            </Space>
            {desc && showField('3') ? <div className="wf-opinion-desc">{desc}</div> : null}
            {showDesc && Object.keys(showDesc).length ? (
              <div className="wf-opinion-desc">
                {Object.entries(showDesc).map(([key, text]) => (
                  <span key={key} style={{ marginRight: 8 }}>{text}</span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="wf-opinion-meta">
          {showField('4') || showField('5') ? <span>{item.operateTime || ''}</span> : null}
          {showField('2') || showField('6') ? (
            <Tag
              style={{ marginInlineEnd: 0, cursor: onSelectNode ? 'pointer' : 'default' }}
              onClick={() => onSelectNode?.(item.nodeKey)}
            >
              {showField('2') ? `${item.nodeName || item.nodeKey || '-'}` : ''}
              {showField('2') && showField('6') ? ' / ' : ''}
              {showField('6') ? actionName : ''}
            </Tag>
          ) : null}
        </div>
      </div>

      <div
        className="wf-opinion-body"
        style={columns > 1 ? { display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: 12 } : undefined}
      >
        <SafeRichTextView html={item.opinion} />
        {item.remarkQuote ? (
          <div className="wf-opinion-quote"><SafeRichTextView html={item.remarkQuote} /></div>
        ) : null}
      </div>

      <ResourceBar item={item} showResource={showResource} />

      {receivers.length ? (
        <div className="wf-opinion-receivers">
          接收人：{shownReceivers.join('、')}
          {receivers.length > 6 ? (
            <Button type="link" size="small" style={{ padding: '0 4px', height: 'auto' }} onClick={onToggleReceiver}>
              {expandedReceiver ? '收起' : `展开（${receivers.length - 6}）`}
            </Button>
          ) : null}
        </div>
      ) : null}

      {item.routeDecision ? <div className="wf-opinion-receivers">路由：{item.routeDecision}</div> : null}

      {item.logUuid ? (
        <div className="wf-opinion-actions">
          <Button type="link" size="small" icon={<CommentOutlined />} onClick={onReply}>回复</Button>
          <Button type="link" size="small" onClick={onQuote}>引用</Button>
          <Button type="link" size="small" onClick={onForward}>转发</Button>
          <Button type="link" size="small" onClick={onToggleReplies}>
            {expandedReplies ? '收起交流' : `交流（${item.replyCount || 0}）`}
          </Button>
          <Button type="link" size="small" icon={<LikeOutlined />} onClick={() => doReaction(item, 'like')}>
            {reactionState(item, 'like') ? '已赞' : '赞'}
          </Button>
          <Button type="link" size="small" icon={<StarOutlined />} onClick={() => doReaction(item, 'collect')}>
            {reactionState(item, 'collect') ? '已收藏' : '收藏'}
          </Button>
          <Button type="link" size="small" icon={<PushpinOutlined />} onClick={() => doReaction(item, 'pin')}>
            {reactionState(item, 'pin') ? '已置顶' : '置顶'}
          </Button>
        </div>
      ) : null}

      <ReplyList
        logUuid={item.logUuid}
        expanded={expandedReplies}
        page={replyPage}
        pages={replyPages}
        onLoadMore={onLoadReplies}
        onReply={(target) => onReplyTo(target.logUuid, target.parentReplyId || 0)}
        reactionState={reactionState}
        doReaction={doReaction}
        showResource={showResource}
        quoteMap={quoteMap}
      />
    </div>
  );
};

export default React.memo(OpinionCard);
