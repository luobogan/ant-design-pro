import React, { useMemo, useState } from 'react';
import { Button, Empty, Input, Modal, Pagination, Radio, Space } from 'antd';
import type { OpinionQuery } from '@/services/workflow';
// @ts-expect-error useModel 由 @umijs/max 的 request 插件在运行时提供
import { useModel } from '@umijs/max';
import SafeRichTextView from './SafeRichTextView';
import FlowOpinionTabs from './FlowOpinionTabs';
import OpinionCard from './OpinionCard';
import ReplyDialog from './ReplyDialog';
import { replyPageKey, rowKey } from './types';
import type { FlowOpinionPanelProps } from './types';
import { useOpinionLogs } from './useOpinionLogs';
import './index.css';

const FlowOpinionPanel: React.FC<FlowOpinionPanelProps> = ({
  instanceId,
  logs,
  total,
  maxHeight,
  emptyText,
  compact,
  opinionDisplay,
  userMap,
  resolveUserName,
  resolveHandlerNames,
  onScroll,
  onSelectNode,
}) => {
  const { initialState } = useModel('@@initialState');
  const currentUserId = String(initialState?.currentUser?.userid || '');
  const opinion = useOpinionLogs({ instanceId, logs, compact, opinionDisplay, currentUserId });
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [draftQuery, setDraftQuery] = useState<OpinionQuery>({});
  const columns = Math.max(1, Math.min(3, Number(opinionDisplay?.remarkColumn || 1)));
  const quoteMap = useMemo(() => {
    const map: Record<string, { opinion?: string; operatorName?: string }> = {};
    opinion.rows.forEach((item: any) => {
      if (!item?.logUuid) return;
      map[String(item.logUuid)] = {
        opinion: item.opinion,
        operatorName: item.operatorName,
      };
    });
    return map;
  }, [opinion.rows]);

  if (total === 0) {
    return (
      <div role="status" style={{ padding: '12px 0' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
      </div>
    );
  }

  const emptyCurrentTab = opinion.rows.length === 0 ? (
    <div role="status" style={{ padding: '12px 0' }}>
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前页签暂无流转记录" />
    </div>
  ) : null;
  const displayTotal = opinion.mode === 'page' ? opinion.pageTotal : total;
  const footer = opinion.mode === 'page' ? (
    <div style={{ textAlign: 'center', paddingTop: 8 }}>
      <Pagination
        size="small"
        current={Number(opinion.query.current || 1)}
        pageSize={Number(opinion.query.size || 20)}
        total={displayTotal}
        showSizeChanger
        showTotal={(t) => `共 ${t} 条`}
        onChange={(current, size) => opinion.setQuery((prev) => ({ ...prev, current, size }))}
      />
    </div>
  ) : (
    <div style={{ fontSize: 12, color: 'var(--th-text-quaternary, #999)', textAlign: 'center', paddingTop: 4 }}>
      {opinion.rows.length < total ? `继续滚动加载（已显示 ${opinion.rows.length} / ${total}）` : '已加载全部'}
    </div>
  );

  if (compact) {
    return (
      <div>
        <div style={{ maxHeight, overflowY: 'auto' }} onScroll={onScroll}>
          {emptyCurrentTab}
          {opinion.rows.map((item, index) => (
            <div className="wf-opinion-compact-row" key={rowKey(item, index)}>
              <span style={{ fontWeight: 600 }}>{item.nodeName || item.nodeKey || '-'}</span>
              <SafeRichTextView html={item.opinion} style={{ color: 'var(--th-text-secondary, #555)' }} />
              <span style={{ color: 'var(--th-text-tertiary, rgba(0,0,0,0.45))' }}>{item.operateTime || ''}</span>
            </div>
          ))}
        </div>
        {footer}
      </div>
    );
  }

  const patchDraft = (key: keyof OpinionQuery, value: string) =>
    setDraftQuery((prev) => ({ ...prev, [key]: value }));

  return (
    <div>
      <Space size={8} wrap style={{ marginBottom: 6 }}>
        <Radio.Group
          size="small"
          optionType="button"
          buttonStyle="solid"
          value={opinion.mode}
          onChange={(e) => opinion.setMode(e.target.value)}
        >
          <Radio.Button value="scroll">滚动</Radio.Button>
          <Radio.Button value="page">分页</Radio.Button>
        </Radio.Group>
        <Input.Search
          allowClear
          size="small"
          style={{ width: 220 }}
          placeholder="关键词：意见/节点/操作人"
          value={opinion.query.keyword || ''}
          onChange={(e) => opinion.setQuery((prev) => ({ ...prev, keyword: e.target.value, current: 1 }))}
          onSearch={() => opinion.setMode('page')}
        />
        <Button
          size="small"
          onClick={() => {
            setDraftQuery({ ...opinion.query });
            setAdvancedOpen(true);
          }}
        >
          高级搜索
        </Button>
      </Space>
      <FlowOpinionTabs
        activeTab={opinion.activeTab}
        onChange={opinion.setActiveTab}
        allCount={opinion.baseRows.length}
        flowTypes={opinion.flowTypes}
      />
      <div style={{ maxHeight, overflowY: 'auto', paddingRight: 2 }} onScroll={opinion.mode === 'scroll' ? onScroll : undefined}>
        {emptyCurrentTab}
        {opinion.rows.length > 0 ? (
          <div className="wf-opinion-list" role="list">
            {opinion.rows.map((item, index) => {
              const key = rowKey(item, index);
              return (
                <OpinionCard
                  key={key}
                  item={item}
                  index={index}
                  columns={columns}
                  userMap={userMap}
                  resolveUserName={resolveUserName}
                  resolveHandlerNames={resolveHandlerNames}
                  showField={opinion.showField}
                  showResource={opinion.showResource}
                  showDesc={opinionDisplay?.showDesc}
                  expandedReceiver={Boolean(opinion.expandedReceivers[key])}
                  onToggleReceiver={() => opinion.setExpandedReceivers((prev) => ({ ...prev, [key]: !prev[key] }))}
                  onSelectNode={onSelectNode}
                  onReply={() => opinion.openReply({ logUuid: item.logUuid, mode: 'reply' })}
                  onQuote={() => opinion.openReply({
                    logUuid: item.logUuid,
                    mode: 'quote',
                    quoteUuid: item.logUuid,
                    quoteHtml: item.opinion,
                    quoteAuthor: item.operatorName,
                  })}
                  onForward={() => opinion.openReply({ logUuid: item.logUuid, mode: 'forward' })}
                  onToggleReplies={() => opinion.toggleReplies(item.logUuid)}
                  expandedReplies={Boolean(opinion.expandedReplies[item.logUuid])}
                  replyPage={opinion.replyPages[replyPageKey(item.logUuid)]}
                  replyPages={opinion.replyPages}
                  onLoadReplies={(logUuid, parentReplyId, current, append) => opinion.loadReplies(logUuid, parentReplyId, current, append)}
                  onReplyTo={(logUuid, parentReplyId) => opinion.openReply({ logUuid, mode: 'reply', parentReplyId })}
                  reactionState={opinion.reactionState}
                  doReaction={opinion.doReaction}
                  quoteMap={quoteMap}
                />
              );
            })}
          </div>
        ) : null}
      </div>
      {footer}
      <Modal
        open={advancedOpen}
        title="流转意见高级搜索"
        okText="查询"
        cancelText="取消"
        onCancel={() => setAdvancedOpen(false)}
        onOk={() => {
          opinion.setQuery({ ...draftQuery, tab: opinion.activeTab, current: 1, size: 20 });
          opinion.setMode('page');
          setAdvancedOpen(false);
        }}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input placeholder="意见正文关键词" value={draftQuery.keyword || ''} onChange={(e) => patchDraft('keyword', e.target.value)} />
          <Input placeholder="操作人ID" value={draftQuery.operator || ''} onChange={(e) => patchDraft('operator', e.target.value)} />
          <Input placeholder="操作人姓名" value={draftQuery.operatorName || ''} onChange={(e) => patchDraft('operatorName', e.target.value)} />
          <Input placeholder="部门" value={draftQuery.dept || ''} onChange={(e) => patchDraft('dept', e.target.value)} />
          <Input placeholder="节点 Key" value={draftQuery.nodeKey || ''} onChange={(e) => patchDraft('nodeKey', e.target.value)} />
          <Input placeholder="开始时间 yyyy-MM-dd HH:mm:ss" value={draftQuery.startTime || ''} onChange={(e) => patchDraft('startTime', e.target.value)} />
          <Input placeholder="结束时间 yyyy-MM-dd HH:mm:ss" value={draftQuery.endTime || ''} onChange={(e) => patchDraft('endTime', e.target.value)} />
        </Space>
      </Modal>
      <ReplyDialog
        target={opinion.replyTarget}
        mode={opinion.replyTarget?.mode || 'reply'}
        content={opinion.replyContent}
        anonymous={opinion.replyAnonymous}
        atUserIds={opinion.atUserIds}
        forwardUserIds={opinion.forwardUserIds}
        resource={opinion.replyResource}
        onContentChange={opinion.setReplyContent}
        onAnonymousChange={opinion.setReplyAnonymous}
        onAtUsersChange={opinion.setAtUserIds}
        onForwardUsersChange={opinion.setForwardUserIds}
        onResourceChange={opinion.setReplyResource}
        onSubmit={opinion.submitReply}
        onClose={opinion.closeReply}
      />
    </div>
  );
};

export default FlowOpinionPanel;
