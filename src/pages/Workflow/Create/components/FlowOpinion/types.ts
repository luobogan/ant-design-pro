export const LOCAL_ACTION: Record<string, string> = {
  '0': '通过',
  '2': '提交',
  '3': '退回',
  '7': '转发',
  '9': '批注',
  a: '意见征询',
  b: '回复',
  h: '转办',
  s: '督办',
  t: '抄送',
  w: '抄送收回',
  y: '批示',
  event: '系统事件',
};

export const opinionType = (logType?: string): string => {
  switch (logType) {
    case '0': return 'approve';
    case '2': return 'submit';
    case '3': return 'reject';
    case '7': return 'forward';
    case 't': return 'circulate';
    // 抄送收回归入「抄送」意见类型过滤口径（意见显示类型里无单独收回项）
    case 'w': return 'circulate';
    case '9': return 'comment';
    default: return logType || 'other';
  }
};

export interface OpinionDisplayLike {
  viewTypeAll?: number;
  showType?: number;
  remarkColumn?: number;
  stNull?: number;
  viewTypes?: string[];
  signFieldIds?: string[];
  vdColumns?: string[];
  vtFlags?: Record<string, boolean>;
  showDesc?: Record<string, string>;
}

export interface FlowOpinionPanelProps {
  instanceId?: string | number;
  logs: any[];
  total: number;
  maxHeight: number;
  emptyText: string;
  compact?: boolean;
  opinionDisplay?: OpinionDisplayLike;
  userMap: Record<string, { name: string; desc?: string }>;
  resolveUserName: (id: string | number) => string;
  resolveHandlerNames: (ids?: string) => string;
  onScroll: React.UIEventHandler<HTMLDivElement>;
  onSelectNode?: (nodeKey?: string) => void;
}

export type ReplyMode = 'reply' | 'quote' | 'forward';

export interface ReplyTarget {
  logUuid: string;
  mode: ReplyMode;
  parentReplyId?: number;
  quoteUuid?: string;
  quoteHtml?: string;
  quoteAuthor?: string;
}

export type ReactionKind = 'like' | 'collect' | 'pin';

export interface ReplyPageState {
  records: any[];
  total: number;
  current: number;
}

export const replyPageKey = (logUuid: string, parentReplyId?: number) =>
  `${logUuid}:${parentReplyId || 0}`;

export const rowKey = (item: any, index: number) =>
  String(item.logUuid || item.id || `${item.nodeKey || 'row'}-${index}`);
