export type MonitorMode = 'pagination' | 'virtual';

export type MonitorQuery = {
  current: number;
  pageSize: number;
  mode: MonitorMode;
  keyword?: string;
  /** 单选兼容字段 */
  defId?: string | number;
  /** 多选流程定义（逗号串在 URL 中传递） */
  defIds?: Array<string | number>;
  deptId?: string | number;
  starter?: string | number;
  currentNodeKey?: string;
  statuses?: Array<string | number>;
  urgent?: number;
  overdue?: boolean;
  anomalyTypes?: number[];
  isTest?: number;
  beginTime?: string;
  endTime?: string;
};

export type MonitorFormValues = Record<string, any>;

export type QuickView = 'ALL' | 'RUNNING' | 'OVERDUE' | 'ANOMALY' | 'TEST' | 'CUSTOM';

export type MonitorLoadErrorKind = 'none' | 'forbidden' | 'error';

/**
 * ProForm 的 getFieldsFormatValue() 会按列 search.transform 把字段名转成后端参数名
 * （status→statuses、overdueFilter→overdue 等），而本模块其余函数统一使用表单原始字段名。
 * 提交时把两种形态归一到表单原始字段名，避免“标签筛选后再点查询”丢条件。
 */
export function normalizeFormValues(values: MonitorFormValues = {}): MonitorFormValues {
  const next: MonitorFormValues = { ...values };
  const move = (rawKey: string, formattedKeys: string[]) => {
    const found = formattedKeys.map((key) => next[key]).find((v) => v != null && v !== '');
    if (found !== undefined) next[rawKey] = found;
    formattedKeys.forEach((key) => {
      delete next[key];
    });
  };

  move('title', ['keyword']);
  move('status', ['statuses']);
  move('urgency', ['urgent']);
  move('overdueFilter', ['overdue']);
  move('anomalyTypesFilter', ['anomalyTypes']);
  move('isTestFilter', ['isTest']);

  if (!next.timeRange && (next.beginTime || next.endTime)) {
    next.timeRange = [next.beginTime, next.endTime];
  }
  delete next.beginTime;
  delete next.endTime;
  return next;
}

export const DEFAULT_MONITOR_QUERY: MonitorQuery = {
  current: 1,
  pageSize: 20,
  mode: 'pagination',
};

const QUICK_FIELDS = ['status', 'overdueFilter', 'anomalyTypesFilter', 'isTestFilter'] as const;

const toPositiveInt = (value: unknown, fallback: number): number => {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

const toOptionalInt = (value: unknown): number | undefined => {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
};

const toList = (value: unknown): string[] => {
  if (value == null || value === '') return [];
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean);
  return String(value)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
};

const toNumberList = (value: unknown): number[] =>
  toList(value)
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v));

const firstValue = (params: URLSearchParams, ...keys: string[]): string | null => {
  for (const key of keys) {
    const value = params.get(key);
    if (value != null && value !== '') return value;
  }
  return null;
};

export function parseMonitorQuery(search: string | URLSearchParams): MonitorQuery {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const mode = params.get('mode') === 'virtual' ? 'virtual' : 'pagination';
  const keyword = firstValue(params, 'keyword', 'title') ?? undefined;
  const defValues = toList(firstValue(params, 'defIds', 'defId'));
  const defId = defValues[0] ?? undefined;
  const deptId = firstValue(params, 'deptId') ?? undefined;
  const starter = firstValue(params, 'starter') ?? undefined;
  const currentNodeKey = firstValue(params, 'currentNodeKey') ?? undefined;
  const statuses = toList(firstValue(params, 'statuses', 'status'));
  const anomalyTypes = toNumberList(firstValue(params, 'anomalyTypes', 'anomalyTypesFilter'));
  const overdueRaw = firstValue(params, 'overdue', 'overdueFilter');
  const isTest = toOptionalInt(firstValue(params, 'isTest', 'isTestFilter') ?? undefined);
  const beginTime = firstValue(params, 'beginTime') ?? undefined;
  const endTime = firstValue(params, 'endTime') ?? undefined;
  const urgent = toOptionalInt(firstValue(params, 'urgent', 'urgency') ?? undefined);

  return {
    current: toPositiveInt(params.get('current'), DEFAULT_MONITOR_QUERY.current),
    pageSize: toPositiveInt(params.get('pageSize'), DEFAULT_MONITOR_QUERY.pageSize),
    mode,
    keyword,
    defId,
    defIds: defValues.length ? defValues : undefined,
    deptId,
    starter,
    currentNodeKey,
    statuses: statuses.length ? statuses : undefined,
    urgent,
    overdue: overdueRaw === 'true' || overdueRaw === '1' ? true : undefined,
    anomalyTypes: anomalyTypes.length ? anomalyTypes : undefined,
    isTest,
    beginTime,
    endTime,
  };
}

export function serializeMonitorQuery(query: MonitorQuery): string {
  const params = new URLSearchParams();
  if (query.current && query.current !== DEFAULT_MONITOR_QUERY.current) {
    params.set('current', String(query.current));
  }
  if (query.pageSize && query.pageSize !== DEFAULT_MONITOR_QUERY.pageSize) {
    params.set('pageSize', String(query.pageSize));
  }
  if (query.mode === 'virtual') {
    params.set('mode', 'virtual');
  }
  if (query.keyword) params.set('keyword', query.keyword);
  if (query.defIds?.length) params.set('defIds', query.defIds.join(','));
  if (query.deptId != null && query.deptId !== '') params.set('deptId', String(query.deptId));
  if (query.starter != null && query.starter !== '') params.set('starter', String(query.starter));
  if (query.currentNodeKey) params.set('currentNodeKey', query.currentNodeKey);
  if (query.statuses?.length) params.set('statuses', query.statuses.join(','));
  if (query.urgent != null) params.set('urgent', String(query.urgent));
  if (query.overdue) params.set('overdue', 'true');
  if (query.anomalyTypes?.length) params.set('anomalyTypes', query.anomalyTypes.join(','));
  if (query.isTest != null) params.set('isTest', String(query.isTest));
  if (query.beginTime) params.set('beginTime', query.beginTime);
  if (query.endTime) params.set('endTime', query.endTime);
  return params.toString();
}

export function formValuesToApiParams(values: MonitorFormValues): Record<string, any> {
  const params: Record<string, any> = {};
  const put = (key: string, value: any) => {
    if (value != null && value !== '') params[key] = value;
  };

  put('keyword', values.title);
  put('defName', values.defName);
  const defValues = toList(values.defId ?? values.defIds);
  if (defValues.length) params.defIds = defValues.join(',');
  put('deptId', values.deptId);
  put('starter', values.starter);
  put('currentNodeKey', values.currentNodeKey);
  put('statuses', values.status);
  put('urgent', values.urgency);

  const overdueRaw = values.overdueFilter;
  if (overdueRaw === true || overdueRaw === 'true' || overdueRaw === 1 || overdueRaw === '1') {
    params.overdue = true;
  }

  const anomalyTypes = toNumberList(values.anomalyTypesFilter);
  if (anomalyTypes.length) {
    params.anomalyTypes = anomalyTypes.join(',');
  }

  if (values.isTestFilter !== '' && values.isTestFilter != null) {
    params.isTest = Number(values.isTestFilter);
  }

  if (Array.isArray(values.timeRange) && values.timeRange.length === 2) {
    put('beginTime', values.timeRange[0]);
    put('endTime', values.timeRange[1]);
  }
  return params;
}

export function queryFromRequestParams(params: Record<string, any>, mode: MonitorMode): MonitorQuery {
  const statuses = toList(params.statuses ?? params.status);
  const anomalyTypes = toNumberList(params.anomalyTypes ?? params.anomalyTypesFilter);
  const overdueRaw = params.overdue ?? params.overdueFilter;
  const urgent = toOptionalInt(params.urgent ?? params.urgency ?? undefined);
  const isTest = toOptionalInt(params.isTest ?? params.isTestFilter ?? undefined);
  const defValues = toList(params.defIds ?? params.defId);
  return {
    current: toPositiveInt(params.current, DEFAULT_MONITOR_QUERY.current),
    pageSize: toPositiveInt(params.pageSize, DEFAULT_MONITOR_QUERY.pageSize),
    mode,
    keyword: params.keyword ?? params.title ?? undefined,
    defId: defValues[0] ?? undefined,
    defIds: defValues.length ? defValues : undefined,
    deptId: params.deptId ?? undefined,
    starter: params.starter ?? undefined,
    currentNodeKey: params.currentNodeKey ?? undefined,
    statuses: statuses.length ? statuses : undefined,
    urgent,
    overdue: overdueRaw === true || overdueRaw === 'true' || overdueRaw === '1' ? true : undefined,
    anomalyTypes: anomalyTypes.length ? anomalyTypes : undefined,
    isTest,
    beginTime: params.beginTime ?? undefined,
    endTime: params.endTime ?? undefined,
  };
}

export function toFormInitialValues(query: MonitorQuery): MonitorFormValues {
  const values: MonitorFormValues = {};
  if (query.keyword) values.title = query.keyword;
  if (query.defIds?.length) values.defId = query.defIds.join(',');
  else if (query.defId != null) values.defId = query.defId;
  if (query.deptId != null) values.deptId = query.deptId;
  if (query.starter != null) values.starter = query.starter;
  if (query.currentNodeKey) values.currentNodeKey = query.currentNodeKey;
  if (query.statuses?.length) values.status = query.statuses.length === 1 ? query.statuses[0] : query.statuses;
  if (query.urgent != null) values.urgency = query.urgent;
  if (query.overdue) values.overdueFilter = 'true';
  if (query.anomalyTypes?.length) values.anomalyTypesFilter = query.anomalyTypes;
  if (query.isTest != null) values.isTestFilter = query.isTest;
  if (query.beginTime && query.endTime) values.timeRange = [query.beginTime, query.endTime];
  return values;
}

function sameNumbers(a: number[] | undefined, b: number[]): boolean {
  if (!a) return false;
  return a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
}

export function deriveQuickView(query: MonitorQuery): QuickView {
  const statusOnlyRunning = query.statuses?.length === 1 && String(query.statuses[0]) === '0';
  const anomalyAll = sameNumbers(query.anomalyTypes, [1, 2, 3]);
  const hasQuickFilter =
    !!query.statuses?.length || !!query.overdue || !!query.anomalyTypes?.length || query.isTest != null;

  if (!hasQuickFilter) return 'ALL';

  if (
    query.isTest === 1 &&
    !query.statuses?.length &&
    !query.overdue &&
    !query.anomalyTypes?.length
  ) {
    return 'TEST';
  }
  if (
    query.overdue &&
    !query.statuses?.length &&
    !query.anomalyTypes?.length &&
    query.isTest == null
  ) {
    return 'OVERDUE';
  }
  if (anomalyAll && !query.statuses?.length && !query.overdue && query.isTest == null) return 'ANOMALY';
  if (statusOnlyRunning && !query.overdue && !query.anomalyTypes?.length && query.isTest == null) {
    return 'RUNNING';
  }
  return 'CUSTOM';
}

export function applyQuickView(formValues: MonitorFormValues, view: QuickView): MonitorFormValues {
  const next: MonitorFormValues = { ...formValues };
  QUICK_FIELDS.forEach((field) => {
    next[field] = undefined;
  });
  if (view === 'RUNNING') next.status = 0;
  if (view === 'OVERDUE') next.overdueFilter = 'true';
  if (view === 'ANOMALY') next.anomalyTypesFilter = [1, 2, 3];
  if (view === 'TEST') next.isTestFilter = 1;
  return next;
}

export function toggleAnomalyType(formValues: MonitorFormValues, type: number): MonitorFormValues {
  const current = toNumberList(formValues.anomalyTypesFilter);
  const exists = current.includes(type);
  const nextTypes = exists ? current.filter((v) => v !== type) : [...current, type];
  const next = { ...formValues };
  next.status = undefined;
  next.overdueFilter = undefined;
  next.isTestFilter = undefined;
  next.anomalyTypesFilter = nextTypes.length ? nextTypes.sort((a, b) => a - b) : undefined;
  return next;
}

export function clearMonitorFormFilters(formValues: MonitorFormValues = {}): MonitorFormValues {
  return {
    ...formValues,
    title: undefined,
    defId: undefined,
    deptId: undefined,
    starter: undefined,
    currentNodeKey: undefined,
    status: undefined,
    urgency: undefined,
    overdueFilter: undefined,
    anomalyTypesFilter: undefined,
    isTestFilter: undefined,
    timeRange: undefined,
  };
}

export function hasActiveMonitorFilter(query: MonitorQuery): boolean {
  return !!(
    query.keyword ||
    query.defId != null ||
    !!query.defIds?.length ||
    query.deptId != null ||
    query.starter != null ||
    query.currentNodeKey ||
    query.statuses?.length ||
    query.urgent != null ||
    query.overdue ||
    query.anomalyTypes?.length ||
    query.isTest != null ||
    query.beginTime ||
    query.endTime
  );
}

export function loadErrorKind(error: any): MonitorLoadErrorKind {
  const status = Number(error?.response?.status ?? error?.status ?? 0);
  const code = Number(error?.code ?? 0);
  const msg = String(error?.msg ?? error?.message ?? '');
  if (status === 403 || code === 403 || /无权限|未授权|forbidden/i.test(msg)) return 'forbidden';
  return 'error';
}
