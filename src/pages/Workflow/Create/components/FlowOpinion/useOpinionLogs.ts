import { useCallback, useEffect, useMemo, useState } from 'react';
import { message } from 'antd';
import { isRichTextEmpty } from '@/components/RichTextEditor';
import {
  addOpinionReply,
  getOpinionPage,
  getOpinionRepliesPage,
  setOpinionReaction,
} from '@/services/workflow';
import type { OpinionQuery } from '@/services/workflow';
import { opinionType, ReactionKind, replyPageKey, ReplyTarget } from './types';
import type { OpinionDisplayLike, ReplyPageState } from './types';

interface UseOpinionLogsOptions {
  instanceId?: string | number;
  logs: any[];
  compact?: boolean;
  opinionDisplay?: OpinionDisplayLike;
  currentUserId: string;
}

const newClientOpId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function useOpinionLogs({ instanceId, logs, compact, opinionDisplay, currentUserId }: UseOpinionLogsOptions) {
  const [activeTab, setActiveTab] = useState('all');
  const [expandedReceivers, setExpandedReceivers] = useState<Record<string, boolean>>({});
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [replyContent, setReplyContent] = useState('');
  const [replyAnonymous, setReplyAnonymous] = useState(false);
  const [atUserIds, setAtUserIds] = useState<number[]>([]);
  const [forwardUserIds, setForwardUserIds] = useState<number[]>([]);
  const [attachmentIds, setAttachmentIds] = useState<number[]>([]);
  const [replyResource, setReplyResource] = useState<any>({});
  const [replyClientOpId, setReplyClientOpId] = useState(() => newClientOpId());
  const [replyPages, setReplyPages] = useState<Record<string, ReplyPageState>>({});
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const [reactionOverride, setReactionOverride] = useState<Record<string, any>>({});
  const [mode, setMode] = useState<'scroll' | 'page'>('scroll');
  const [query, setQuery] = useState<OpinionQuery>({ tab: 'all', current: 1, size: 20 });
  const [pageData, setPageData] = useState<{ total: number; records: any[] }>({ total: 0, records: [] });

  useEffect(() => {
    setQuery((prev) => ({ ...prev, tab: activeTab, current: 1 }));
  }, [activeTab]);

  useEffect(() => {
    if (mode !== 'page' || instanceId == null) return;
    let cancelled = false;
    getOpinionPage(instanceId, query)
      .then((res) => {
        if (cancelled) return;
        const data = res.data || { total: 0, records: [] };
        setPageData({ total: Number(data.total || 0), records: data.records || [] });
      })
      .catch((error: any) => message.error(error?.message || '加载分页意见失败'));
    return () => { cancelled = true; };
  }, [mode, instanceId, query]);

  const baseRows = useMemo(() => {
    let list = Array.isArray(logs) ? [...logs] : [];
    if (opinionDisplay?.stNull === 1) {
      list = list.filter((item) => !isRichTextEmpty(item.opinion) || Boolean(item.remarkQuote));
    }
    if (opinionDisplay?.showType === 0) {
      const seen = new Set<string>();
      list = list.filter((item) => {
        const key = String(item.nodeKey || '_');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (opinionDisplay?.viewTypeAll !== 1 && opinionDisplay?.viewTypes?.length) {
      list = list.filter((item) => opinionDisplay.viewTypes?.includes(opinionType(item.logType)));
    }
    const vtFlags = opinionDisplay?.vtFlags || {};
    const vtKeys = Object.keys(vtFlags);
    if (vtKeys.length) {
      list = list.filter((item) => {
        const type = opinionType(item.logType);
        return !(type in vtFlags) || vtFlags[type] !== false;
      });
    }
    return list;
  }, [logs, opinionDisplay?.showType, opinionDisplay?.stNull, opinionDisplay?.viewTypeAll, opinionDisplay?.viewTypes, opinionDisplay?.vtFlags]);

  const flowTypes = useMemo(
    () => new Set(baseRows.map((item) => String(item.flowType || 'main'))),
    [baseRows],
  );
  useEffect(() => {
    if (activeTab !== 'all' && activeTab !== 'atMe' && !flowTypes.has(activeTab)) {
      setActiveTab('all');
    }
  }, [activeTab, flowTypes]);

  const rows = useMemo(() => {
    if (mode === 'page') return pageData.records;
    if (compact || activeTab === 'all') return baseRows;
    if (activeTab === 'atMe') {
      if (!currentUserId) return [];
      return baseRows.filter((item) => (item.mentionUserIds || []).some((id: any) => String(id) === currentUserId));
    }
    return baseRows.filter((item) => String(item.flowType || 'main') === activeTab);
  }, [baseRows, activeTab, compact, currentUserId, mode, pageData.records]);

  const fieldSet = useMemo(
    () => new Set((opinionDisplay?.signFieldIds || []).map(String)),
    [opinionDisplay?.signFieldIds],
  );
  const showField = useCallback((id: string) => fieldSet.size === 0 || fieldSet.has(id), [fieldSet]);

  const vdSet = useMemo(
    () => new Set((opinionDisplay?.vdColumns || []).map(String)),
    [opinionDisplay?.vdColumns],
  );
  const showResource = useCallback(
    (key: string) => vdSet.size === 0 || vdSet.has(key) || vdSet.has('vdcomments'),
    [vdSet],
  );

  const loadReplies = useCallback(async (logUuid: string, parentReplyId?: number, current = 1, append = false) => {
    if (!logUuid) return;
    const key = replyPageKey(logUuid, parentReplyId);
    try {
      const res = await getOpinionRepliesPage(logUuid, { parentReplyId, current, size: 5 });
      const data = res.data || { total: 0, current, records: [] };
      setReplyPages((prev) => {
        const old = prev[key] || { records: [], total: 0, current: 0 };
        return {
          ...prev,
          [key]: {
            records: append ? [...old.records, ...(data.records || [])] : (data.records || []),
            total: Number(data.total || 0),
            current: Number(data.current || current),
          },
        };
      });
    } catch (error: any) {
      message.error(error?.message || '加载回复失败');
    }
  }, []);

  const toggleReplies = useCallback((logUuid: string) => {
    const next = !expandedReplies[logUuid];
    setExpandedReplies((prev) => ({ ...prev, [logUuid]: next }));
    if (next && !replyPages[replyPageKey(logUuid)]) loadReplies(logUuid);
  }, [expandedReplies, replyPages, loadReplies]);

  const openReply = useCallback((target: ReplyTarget) => {
    setReplyTarget(target);
    setReplyContent('');
    setReplyAnonymous(false);
    setAtUserIds([]);
    setForwardUserIds([]);
    setAttachmentIds([]);
    setReplyResource({});
    setReplyClientOpId(newClientOpId());
  }, []);

  const reactionKey = useCallback((item: any) => {
    const isReply = item?.parentReplyId !== undefined && item?.id != null;
    return isReply ? `reply:${item.id}` : String(item?.logUuid || item?.id || '');
  }, []);

  const reactionState = useCallback((item: any, kind: ReactionKind) => {
    const key = reactionKey(item);
    const override = reactionOverride[key] || {};
    if (kind === 'like') return Boolean(override.isLiked ?? item.isLiked);
    if (kind === 'collect') return Boolean(override.isCollected ?? item.isCollected);
    return Boolean(override.isPinned ?? item.isPinned);
  }, [reactionKey, reactionOverride]);

  const doReaction = useCallback(async (item: any, kind: ReactionKind) => {
    const isReply = item.parentReplyId !== undefined && item.id != null;
    const targetId = isReply ? String(item.id) : String(item.logUuid || '');
    if (!targetId) {
      message.warning('历史意见缺少稳定ID，暂不支持互动');
      return;
    }
    const on = !reactionState(item, kind);
    try {
      await setOpinionReaction(isReply ? 'reply' : 'log', targetId, kind, on);
      const key = reactionKey(item);
      setReactionOverride((prev) => {
        const current = prev[key] || {};
        const next = { ...current };
    if (kind === 'like') {
      next.isLiked = on;
      next.likeCount = Math.max(0, Number(current.likeCount ?? item.likeCount ?? 0) + (on ? 1 : -1));
    }
    if (kind === 'collect') next.isCollected = on;
    // 置顶是全局状态，立即刷新页面；不按当前用户保存 override。
    if (kind === 'pin') next.isPinned = on;
        return { ...prev, [key]: next };
      });
      message.success(on ? '操作成功' : '已取消');
    } catch (error: any) {
      message.error(error?.message || '操作失败');
    }
  }, [reactionKey, reactionState]);

  const closeReply = useCallback(() => {
    setReplyTarget(null);
    setReplyContent('');
    setReplyAnonymous(false);
    setAtUserIds([]);
    setForwardUserIds([]);
    setAttachmentIds([]);
    setReplyResource({});
    setReplyClientOpId(newClientOpId());
  }, []);

  const submitReply = useCallback(async () => {
    if (!replyTarget || isRichTextEmpty(replyContent)) {
      message.warning('请输入回复内容');
      return;
    }
    const target = replyTarget;
    try {
      await addOpinionReply(target.logUuid, {
        content: replyContent,
        replyType: target.mode === 'forward' ? 'forward' : target.quoteUuid ? 'quote' : target.parentReplyId ? 'reply' : 'comment',
        quoteUuid: target.quoteUuid,
        parentReplyId: target.parentReplyId,
        anonymous: replyAnonymous,
        clientOpId: replyClientOpId,
        atUserIds,
        forwardUserIds,
        attachmentIds,
        opinionResource: replyResource,
      });
      message.success('提交成功');
      await loadReplies(target.logUuid);
      if (target.parentReplyId) {
        await loadReplies(target.logUuid, target.parentReplyId);
        setExpandedReplies((prev) => ({ ...prev, [target.logUuid]: true }));
      }
      closeReply();
    } catch (error: any) {
      message.error(error?.message || '提交失败');
    }
  }, [replyTarget, replyContent, replyAnonymous, replyClientOpId, atUserIds, forwardUserIds, attachmentIds, replyResource, loadReplies, closeReply]);

  return {
    activeTab,
    setActiveTab,
    baseRows,
    flowTypes,
    mode,
    setMode,
    query,
    setQuery,
    pageTotal: pageData.total,
    rows,
    showField,
    showResource,
    expandedReceivers,
    setExpandedReceivers,
    replyTarget,
    openReply,
    replyContent,
    setReplyContent,
    replyAnonymous,
    setReplyAnonymous,
    atUserIds,
    setAtUserIds,
    forwardUserIds,
    setForwardUserIds,
    attachmentIds,
    setAttachmentIds,
    replyResource,
    setReplyResource,
    replyClientOpId,
    replyPages,
    loadReplies,
    expandedReplies,
    toggleReplies,
    reactionState,
    doReaction,
    submitReply,
    closeReply,
  };
}
