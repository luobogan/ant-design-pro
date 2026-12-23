import { history, useAccess, useModel, useSearchParams } from '@umijs/max';
import { PageContainer } from '@ant-design/pro-components';
import StandardTable from '@/components/StandardTable';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Alert, Badge, Button, Card, Modal, Input, Select, Statistic, Tag, message, Space, Row, Col, Table, Dropdown, Empty, Segmented } from 'antd';
import type { ProFormInstance } from '@ant-design/pro-components';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  monitorList,
  forceRecallInstance,
  forceArchiveInstance,
  deleteInstanceById,
  batchMonitorAction,
  stopInstance,
  resumeInstance,
  cancelInstance,
  urgeTask,
  listNodes,
  monitorAnomalySummary,
  listDefinitions,
  monitorStats,
  monitorRejectableNodes,
  monitorRejectTo,
  resolveArchiveRecall,
  isNodeArchiveApplicable,
} from '@/services/workflow';
import { list as userList } from '@/services/system/user';
import type {
  MonitorInstanceItem,
  MonitorBatchResult,
  MonitorAnomalySummary,
  MonitorStats,
  WfProcessNode,
  WfProcessDefinition,
  ResolvedArchiveRecall,
} from '@/services/workflow';
import { BrowserControl } from '@/components/FormMode/BrowserControl';
import MonitorDetailDrawer from './MonitorDetailDrawer';
import RejectNodePicker from '@/components/Workflow/RejectNodePicker';
import { pickPayload } from '@/utils/utils';
import {
  applyQuickView,
  clearMonitorFormFilters,
  deriveQuickView,
  formValuesToApiParams,
  hasActiveMonitorFilter,
  loadErrorKind,
  normalizeFormValues,
  parseMonitorQuery,
  queryFromRequestParams,
  serializeMonitorQuery,
  toFormInitialValues,
} from './monitorQuery';
import type { MonitorLoadErrorKind, MonitorMode, MonitorQuery, QuickView } from './monitorQuery';

/** 实例状态：0运行中 1通过 2不通过 3撤销 4暂停 5草稿 */
const INSTANCE_STATUS: Record<number, { text: string; color: string }> = {
  0: { text: '运行中', color: 'processing' },
  1: { text: '通过', color: 'success' },
  2: { text: '不通过', color: 'error' },
  3: { text: '撤销', color: 'default' },
  4: { text: '暂停', color: 'warning' },
  5: { text: '草稿', color: 'warning' },
};

/** 异常类型 → 编码（与后端 MonitorInstanceQuery.anomalyTypes 按：1业务行缺失 2requestId未回填 3部署漂移） */
const ANOMALY_OPTIONS = [
  { label: '业务行缺失', value: 1 },
  { label: 'requestId未回填', value: 2 },
  { label: '部署漂移', value: 3 },
];

const QUICK_VIEW_OPTIONS: { value: QuickView; label: string }[] = [
  { value: 'ALL', label: '全部' },
  { value: 'RUNNING', label: '运行中' },
  { value: 'OVERDUE', label: '超时' },
  { value: 'ANOMALY', label: '异常' },
];

const VIRTUAL_PAGE_SIZE = 200;
const VIRTUAL_MAX_ROWS = 5000;

/**
 * ProTable 会把搜索表单值合并进 request params。URL 初始化的表单值（如 overdueFilter='true'）
 * 在快捷视图切换后可能残留，导致新筛选被旧值覆盖；这些字段一律以页面状态 apiParams 为准。
 */
const REQUEST_FILTER_KEYS = [
  'title', 'defName', 'defId', 'defIds', 'deptId', 'starter', 'currentNodeKey',
  'status', 'statuses', 'urgency', 'urgent',
  'overdue', 'overdueFilter', 'anomalyTypes', 'anomalyTypesFilter',
  'isTest', 'isTestFilter', 'timeRange', 'beginTime', 'endTime',
] as const;

const MonitorEmptyState: React.FC<{
  kind: 'empty' | 'filtered' | MonitorLoadErrorKind;
  canAdmin: boolean;
  onRefresh: () => void;
  onClear: () => void;
}> = ({ kind, canAdmin, onRefresh, onClear }) => {
  if (kind === 'forbidden') {
    return (
      <div role="status" style={{ padding: 32, textAlign: 'center' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无查看权限">
          <Button onClick={() => history.goBack()}>返回上一页</Button>
        </Empty>
      </div>
    );
  }
  if (kind === 'error') {
    return (
      <div role="status" style={{ padding: 32, textAlign: 'center' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="数据加载失败">
          <Button type="primary" onClick={onRefresh}>重新加载</Button>
        </Empty>
      </div>
    );
  }
  if (kind === 'filtered') {
    return (
      <div role="status" style={{ padding: 32, textAlign: 'center' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到符合条件的流程实例">
          <Button type="primary" onClick={onClear}>清空筛选</Button>
        </Empty>
      </div>
    );
  }
  return (
    <div role="status" style={{ padding: 32, textAlign: 'center' }}>
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无流程实例">
        <Space>
          {canAdmin && <Button type="primary" onClick={() => history.push('/workflow/create/start')}>去发起流程</Button>}
          <Button onClick={onRefresh}>刷新</Button>
        </Space>
      </Empty>
    </div>
  );
};

const MonitorList: React.FC = () => {
const [searchParams, setSearchParams] = useSearchParams();
const initialQueryRef = useRef<MonitorQuery>(parseMonitorQuery(searchParams));
const initialFormValues = useMemo(() => toFormInitialValues(initialQueryRef.current), []);
const [apiParams, setApiParams] = useState<Record<string, any>>(() => formValuesToApiParams(initialFormValues));
const initialDeptId = initialQueryRef.current.deptId;
const actionRef = useRef<ActionType | undefined>(undefined);
// 是否管理员：委托人(被授权监控的非管理员)只看只读列表/详情，强制动作按钮隐藏
const { canAdmin } = useAccess();
const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  // 只读详情抽屉
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRecord, setDetailRecord] = useState<MonitorInstanceItem | undefined>(undefined);
  // 异常聚合（异常 Tab 卡片）
  const [anomaly, setAnomaly] = useState<MonitorAnomalySummary | undefined>(undefined);
  // 看板统计（状态分布 / 超时 / 异常 / 按流程定义分布 / 平均耗时）
  const [stats, setStats] = useState<MonitorStats | undefined>(undefined);
  // 部门（通用浏览按钮 2=部门单选）：选中后按部门展开发起人ID串→后端 startersStr
  const [deptId, setDeptId] = useState<number | string | undefined>(initialDeptId);
  const formRef = useRef<ProFormInstance | undefined>(undefined);

  const [tableMode, setTableMode] = useState<MonitorMode>(initialQueryRef.current.mode);
  const [total, setTotal] = useState(0);
  const [loadError, setLoadError] = useState<MonitorLoadErrorKind>('none');
  const [activeQuickView, setActiveQuickView] = useState<QuickView>(deriveQuickView(initialQueryRef.current));
  const [activeAnomalyTypes, setActiveAnomalyTypes] = useState<number[]>(initialQueryRef.current.anomalyTypes || []);
  const activeAnomalyTypesRef = useRef<number[]>(initialQueryRef.current.anomalyTypes || []);
  const [tableBodyHeight, setTableBodyHeight] = useState(480);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  // 检索下拉：流程定义、发起人均走通用浏览按钮（控件内部加载候选，不再整表拉用户）
  const [formDefId, setFormDefId] = useState<string | number | undefined>(initialFormValues.defId);
  const [starterId, setStarterId] = useState<string | number | undefined>(initialFormValues.starter);
  // 当前节点：E9 同款「按流程定义联动加载节点候选」，不再是文本手输 nodeKey
  const [nodeOptions, setNodeOptions] = useState<{ label: string; value: string }[]>([]);
  const [currentNodeKeyValue, setCurrentNodeKeyValue] = useState<string | undefined>(initialFormValues.currentNodeKey);
  const [statsDetailOpen, setStatsDetailOpen] = useState(false);
  /**
   * 流程定义列表（含归档 / 撤回策略两列）。
   *
   * <p>监控端<strong>不另存策略</strong>：按 defId 从这里取 {@code archive_manage / recall_manage}，
   * 与流程设计侧配置同源，实现「设计侧配置 → 监控侧跟随」。</p>
   */
  const [defs, setDefs] = useState<WfProcessDefinition[]>([]);

  const loadAnomaly = () => {
    monitorAnomalySummary()
      .then((res: any) => setAnomaly(pickPayload(res) || {}))
      .catch(() => setAnomaly(undefined));
  };

  const initialFormAppliedRef = useRef(false);
  /** 初始化时 ProTable 自动 submit 会带空表单值，忽略这一次，避免覆盖 URL 恢复的筛选 */
  const skipInitialSubmitRef = useRef(false);

  useEffect(() => {
    if (initialFormAppliedRef.current || !formRef.current) return;
    initialFormAppliedRef.current = true;
    if (Object.keys(initialFormValues).length === 0) return;
    formRef.current.setFieldsValue(initialFormValues);
    setApiParams(formValuesToApiParams(initialFormValues));
    skipInitialSubmitRef.current = true;
    formRef.current.submit();
  }, [initialFormValues]);

  useEffect(() => {
    if (total <= 0 || tableMode !== 'virtual') return;
    if (total <= 1000 || total > VIRTUAL_MAX_ROWS) {
      message.warning(
        total > VIRTUAL_MAX_ROWS
          ? `数据量 ${total} 条，超过高性能模式上限，已切回分页模式`
          : `当前仅 ${total} 条，未达到高性能模式门槛（>1000），已切回分页模式`,
      );
      setTableMode('pagination');
      const query = parseMonitorQuery(searchParams);
      query.mode = 'pagination';
      query.current = 1;
      const serialized = serializeMonitorQuery(query);
      if (serialized !== searchParams.toString()) {
        setSearchParams(serialized, { replace: true });
      }
      actionRef.current?.reload?.();
    }
  }, [total, tableMode, searchParams, setSearchParams]);

  useEffect(() => {
    const updateHeight = () => {
      const top = tableWrapRef.current?.getBoundingClientRect().top ?? 240;
      setTableBodyHeight(Math.max(320, Math.floor(window.innerHeight - top - 120)));
    };
    updateHeight();
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, []);

  useEffect(() => {
    loadAnomaly();
    monitorStats()
      .then((res: any) => setStats(pickPayload(res) || {}))
      .catch(() => setStats(undefined));
    loadDefs();
  }, []);

  // 当前节点候选：E9 同款按流程定义联动——选了流程（含多选）就只加载这些定义的节点，
  // 未选流程则回退到已加载的全部定义，避免「没选流程就没法筛节点」的功能退化。
  useEffect(() => {
    const ids = formDefId
      ? String(formDefId).split(',').map((v) => v.trim()).filter(Boolean)
      : defs.map((d) => String(d.id));
    if (!ids.length) {
      setNodeOptions([]);
      return;
    }
    let alive = true;
    Promise.all(
      ids.map((id) =>
        listNodes(id)
          .then((res: any) => (res?.data || []) as WfProcessNode[])
          .catch(() => [] as WfProcessNode[]),
      ),
    ).then((lists) => {
      if (!alive) return;
      const seen = new Set<string>();
      const options: { label: string; value: string }[] = [];
      ([] as WfProcessNode[]).concat(...lists).forEach((n) => {
        if (!n.nodeKey || seen.has(n.nodeKey)) return;
        seen.add(n.nodeKey);
        options.push({ label: `${n.nodeName || n.nodeKey}（${n.nodeKey}）`, value: n.nodeKey });
      });
      setNodeOptions(options);
    });
    return () => {
      alive = false;
    };
  }, [formDefId, defs]);

  /**
   * 加载流程定义列表。
   *
   * <p>用途：按 defId 取<strong>归档 / 撤回策略</strong>
   * （{@code archive_manage / recall_manage}）—— 监控端<strong>不另存配置</strong>，
   * 完全派生自流程设计侧的配置（单一事实源）。</p>
   *
   * <p>复用列表接口而非逐实例请求：定义数量有限，一次拉全量即可，避免 N+1。</p>
   */
  const loadDefs = () => {
    listDefinitions()
      .then((res: any) => {
        const list: WfProcessDefinition[] = pickPayload(res) || [];
        setDefs(list);
      })
      .catch(() => {
        setDefs([]);
      });
  };

  /**
   * 取某流程的归档 / 撤回策略（已归一化，口径与后端一致）。
   *
   * <p>未配置 → 既有能力保持开启、全新能力（归档后收回 / 干预）关闭；
   * 显式配置 → 一律按配置裁决。</p>
   */
  const policyOf = (defId?: string | number): ResolvedArchiveRecall =>
    resolveArchiveRecall(defs.find((d: any) => String(d.id) === String(defId)));

  const currentFormValues = () => {
    const format = (formRef.current as any)?.getFieldsFormatValue;
    return (typeof format === 'function' ? format() : formRef.current?.getFieldsValue()) || {};
  };

  const applyFormPatch = async (patch: Record<string, any>) => {
    setSelectedRowKeys([]);
    const values = { ...normalizeFormValues(currentFormValues()), ...patch };
    // antd 对 setFieldsValue(undefined) 不会可靠清空已有控件值（URL 初始化的 overdueFilter='true'
    // 会残留）。先重置再写入归一化后的完整值，保证表单与最终查询完全一致。
    formRef.current?.resetFields();
    formRef.current?.setFieldsValue(values);
    // 不再调用 submit：它的 onSubmit 会把表单残留旧字段回写进 apiParams，覆盖新筛选。
    // 查询由 apiParams 变化触发 ProTable 重新请求。
    setApiParams(formValuesToApiParams(values));
    actionRef.current?.setPageInfo?.({ current: 1 });
  };

  const handleQuickView = (view: QuickView) => {
    if (view === 'ALL') {
      setDeptId(undefined);
      activeAnomalyTypesRef.current = [];
      setActiveQuickView('ALL');
      setActiveAnomalyTypes([]);
      applyFormPatch(clearMonitorFormFilters(currentFormValues()));
      return;
    }
    const nextTypes = view === 'ANOMALY' ? [1, 2, 3] : [];
    const patch = applyQuickView(currentFormValues(), view);
    activeAnomalyTypesRef.current = nextTypes;
    setActiveQuickView(view);
    setActiveAnomalyTypes(nextTypes);
    applyFormPatch(patch);
  };

  const handleAnomalyType = (type: number) => {
    const current = activeAnomalyTypesRef.current;
    const nextTypes = current.includes(type)
      ? current.filter((v) => v !== type).sort((a, b) => a - b)
      : [...current, type].sort((a, b) => a - b);
    activeAnomalyTypesRef.current = nextTypes;
    setActiveAnomalyTypes(nextTypes);
    setActiveQuickView(
      nextTypes.length === 3 ? 'ANOMALY' : nextTypes.length ? 'CUSTOM' : 'ALL',
    );
    applyFormPatch({
      ...currentFormValues(),
      status: undefined,
      overdueFilter: undefined,
      isTestFilter: undefined,
      anomalyTypesFilter: nextTypes.length ? nextTypes : undefined,
    });
  };

  const handleClearFilters = () => {
    setDeptId(undefined);
    setActiveQuickView('ALL');
    activeAnomalyTypesRef.current = [];
    setActiveAnomalyTypes([]);
    applyFormPatch(clearMonitorFormFilters(currentFormValues()));
  };

  // 强制意见弹窗（强制收回 / 强制归档 复用）
  // 强制收回额外带「收回至」目标节点：传 defId 时异步加载该流程可停留的节点
  const [opinionOpen, setOpinionOpen] = useState(false);
  const [opinionTitle, setOpinionTitle] = useState('');
  const [opinionVal, setOpinionVal] = useState('');
  const [opinionNodes, setOpinionNodes] = useState<{ label: string; value: string }[]>([]);
  const [opinionTarget, setOpinionTarget] = useState<string | undefined>(undefined);
  const opinionCb = useRef<((op?: string, target?: string) => void) | undefined>(undefined);

  // 监控「回退」：可退回节点选择弹窗（已办理过的节点 + 创建节点）
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectCandidates, setRejectCandidates] = useState<any>(null);
  const [rejectRecord, setRejectRecord] = useState<MonitorInstanceItem | undefined>();
  const [rejectLoading, setRejectLoading] = useState(false);

  const askOpinion = (title: string, cb: (op?: string, target?: string) => void, defId?: string) => {
    setOpinionTitle(title);
    setOpinionVal('');
    setOpinionNodes([]);
    setOpinionTarget(undefined);
    opinionCb.current = cb;
    setOpinionOpen(true);
    if (!defId) {
      return;
    }
    // 收回落点候选：仅「引擎能停住」的办理节点可入选（网关(7)/归档(3)/等待(5)/自动(6) 不进候选），
    // 再按流程级「强制收回落点范围」收窄：
    //   create    = 仅创建节点
    //   history   = 创建节点 + 审批/提交节点（真正的「已办」由后端按实例历史强校验）
    //   all       = 任意可停留节点
    //   specified = 仅指定清单（recallTargetNodeKeys）
    const scope = policyOf(defId).recallTargetScope;
    const specified = policyOf(defId).recallTargetNodeKeys || [];
    listNodes(defId)
      .then((res: any) => {
        const list: WfProcessNode[] = (res?.data || []) as any;
        const stoppable = (n: WfProcessNode) =>
          n.nodeType === 0 || n.nodeType === 1 || n.nodeType === 2;
        const inScope = (n: WfProcessNode) => {
          if (scope === 'create') return n.nodeType === 0;
          if (scope === 'specified') return specified.includes(n.nodeKey as string);
          // history / all：创建节点始终可选，其余为办理节点
          return stoppable(n);
        };
        const opts = list
          .filter(inScope)
          .map((n) => ({
            label: `${n.nodeName || n.nodeKey}${n.nodeType === 0 ? '（创建/填单）' : ''}`,
            value: n.nodeKey as string,
          }));
        setOpinionNodes(opts);
        const create = list.find((n) => n.nodeType === 0 && inScope(n));
        setOpinionTarget(create?.nodeKey);
      })
      .catch(() => setOpinionNodes([]));
  };

  /** 详情：只读监控抽屉（复用 InstanceFlow，隐藏办理按钮） */
  const openDetail = (record: MonitorInstanceItem) => {
    setDetailRecord(record);
    setDetailOpen(true);
  };

  /** 在办理视图中打开（需办理时使用，非只读） */
  const openProgress = (record: MonitorInstanceItem) => {
    window.open(
      `/workflow/create/start?defId=${record.defId}&mode=instance&instanceId=${record.id}`,
      '_blank',
    );
  };

  const handleStop = async (record: MonitorInstanceItem) => {
    try {
      await stopInstance(record.id as string);
      message.success('已暂停');
      actionRef.current?.reload();
    } catch (e: any) {
      message.error(e?.msg || '暂停失败');
    }
  };

  const handleResume = async (record: MonitorInstanceItem) => {
    try {
      await resumeInstance(record.id as string);
      message.success('已恢复');
      actionRef.current?.reload();
    } catch (e: any) {
      message.error(e?.msg || '恢复失败');
    }
  };

  const handleRecall = (record: MonitorInstanceItem) => {
    askOpinion(
      '强制收回（原地回退，实例不终止）',
      async (op, target) => {
        try {
          await forceRecallInstance(record.id as string, op, target);
          message.success('已强制收回');
          actionRef.current?.reload();
        } catch (e: any) {
          message.error(e?.msg || '强制收回失败');
        }
      },
      record.defId,
    );
  };

  // 监控「回退」：拉取已办理过的节点 + 创建节点，弹窗让用户选目标（区别于「强制收回」的全流程候选）
  const handleReject = async (record: MonitorInstanceItem) => {
    if (record.isTest === 1) {
      message.warning('历史测试实例不支持回退（旧测试入口已废弃）');
      return;
    }
    try {
      setRejectRecord(record);
      const res: any = await monitorRejectableNodes(record.id as string);
      const data = res?.data || {};
      const list: any[] = Array.isArray(data.nodes) ? data.nodes : [];
      if (!list.length) {
        message.warning('该实例当前无可退回节点（无已办理的节点）');
        return;
      }
      setRejectCandidates(data);
      setRejectOpen(true);
    } catch (e: any) {
      message.error(e?.msg || e?.message || '查询可退回节点失败');
    }
  };

  const handleRejectOk = async (params: {
    targetNodeKey: string;
    opinion: string;
    resubmitMode: number;
  }) => {
    if (!rejectRecord) return;
    setRejectLoading(true);
    try {
      await monitorRejectTo(rejectRecord.id as string, params);
      message.success('已回退');
      setRejectOpen(false);
      actionRef.current?.reloadAndRest?.();
    } catch (e: any) {
      message.error(e?.msg || e?.message || '回退失败');
    } finally {
      setRejectLoading(false);
    }
  };

  const handleArchive = (record: MonitorInstanceItem) => {
    askOpinion('强制归档（强制办结）', async (op) => {
      try {
        await forceArchiveInstance(record.id as string, op);
        message.success('已强制归档');
        actionRef.current?.reload();
      } catch (e: any) {
        message.error(e?.msg || '强制归档失败');
      }
    });
  };

  /** 终止(撤销)：复用实例级 cancel（→CANCELED，终结实例，区别于「强制收回」的保留重填） */
  const handleCancel = (record: MonitorInstanceItem) => {
    askOpinion('终止（撤销作废）', async (op) => {
      try {
        await cancelInstance(record.id as string, op);
        message.success('已终止');
        actionRef.current?.reload();
      } catch (e: any) {
        message.error(e?.msg || '终止失败');
      }
    });
  };

  const handleDelete = async (record: MonitorInstanceItem) => {
    try {
      await deleteInstanceById(record.id as string);
      message.success('已强制删除');
      actionRef.current?.reloadAndRest?.();
    } catch (e: any) {
      message.error(e?.msg || '强制删除失败');
    }
  };

  const handleBatch = (action: string, label: string) => {
    const ids = selectedRowKeys.map(String);
    if (ids.length === 0) {
      message.warning('请先勾选流程');
      return;
    }
    Modal.confirm({
      title: `确认${label}选中的 ${ids.length} 个流程？`,
      onOk: async () => {
        try {
          const res: any = await batchMonitorAction(action, ids);
          const data: MonitorBatchResult = pickPayload(res) || {};
          const ok = data.success || [];
          const fail = data.failed || {};
          const failCount = Object.keys(fail).length;
          if (failCount === 0) {
            message.success(`已${label} ${ok.length} 个`);
          } else {
            message.warning(
              `成功 ${ok.length}，失败 ${failCount}：${Object.entries(fail)
                .map(([k, v]) => `${k}:${v}`)
                .join('; ')}`,
            );
          }
          setSelectedRowKeys([]);
          actionRef.current?.reloadAndRest?.();
        } catch (e: any) {
          message.error(e?.msg || '批量操作失败');
        }
      },
    });
  };

  const columns: ProColumnsCompat[] = [
    {
      title: '流程标题',
      dataIndex: 'title',
      ellipsis: true,
      render: (_, r) => <a onClick={() => openDetail(r)}>{r.title || '-'}</a>,
      // 检索按后端 keyword（标题模糊）；dataIndex 仅用于表格展示
      search: { transform: (v) => (v ? { keyword: v } : {}) },
    },
    { title: '流程名称', dataIndex: 'defName', ellipsis: true },
    {
      title: '流程定义',
      dataIndex: 'defId',
      hideInTable: true,
      // 表单模式通用浏览按钮：34=多流程定义，外层可直接输入搜索，也可点“选择”打开浏览弹窗
      formItemRender: (_schema, config, form) => (
        <BrowserControl
          browserType={34}
          value={formDefId}
          onChange={(v: any) => {
            const next = String(v ?? '') || undefined;
            setFormDefId(next);
            config.onChange?.(next);
            form?.setFieldsValue?.({ defId: next });
            form?.submit?.();
          }}
          placeholder="输入关键字搜索流程定义（可多选）"
          showTypeTag={false}
          style={{ width: '100%' }}
        />
      ),
      search: { transform: (v) => (v != null ? { defId: v } : {}) },
    },
    // 仅表格展示列：当前 pro-components 版本不识别 hideInSearch，须用 search: false 才不渲染进搜索表单
    { title: '发起人', dataIndex: 'starterName', search: false },
    {
      title: '部门',
      dataIndex: 'deptId',
      hideInTable: true,
      // 通用浏览按钮 2=部门单选：选中的部门在 request 里展开为发起人ID串（startersStr）
      formItemRender: (_schema, config, form) => (
        <BrowserControl
          browserType={2}
          value={deptId}
          onChange={(v: any) => {
            const next = String(v ?? '') || undefined;
            setDeptId(next);
            config.onChange?.(next);
            form?.setFieldsValue?.({ deptId: next });
            form?.submit?.();
          }}
          placeholder="选择部门（按部门筛选发起人）"
          showTypeTag={false}
          style={{ width: '100%' }}
        />
      ),
      search: { transform: (v) => (v != null ? { deptId: v } : {}) },
    },
    {
      title: '发起人',
      dataIndex: 'starter',
      hideInTable: true,
      // 通用浏览按钮 1=人力资源单选：候选由控件内部按需加载，不再整表拉用户
      formItemRender: (_schema, config, form) => (
        <BrowserControl
          browserType={1}
          value={starterId}
          onChange={(v: any) => {
            const next = String(v ?? '') || undefined;
            setStarterId(next);
            config.onChange?.(next);
            form?.setFieldsValue?.({ starter: next });
            form?.submit?.();
          }}
          placeholder="选择发起人"
          showTypeTag={false}
          style={{ width: '100%' }}
        />
      ),
      search: { transform: (v) => (v != null ? { starter: v } : {}) },
    },
    {
      title: '当前节点',
      dataIndex: 'currentNodeKey',
      hideInTable: true,
      // E9 同款节点浏览：按流程定义联动加载节点候选，选节点名而不是手输 nodeKey
      formItemRender: (_schema, config, form) => (
        <Select
          value={currentNodeKeyValue || undefined}
          options={nodeOptions}
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={formDefId ? '选择当前节点（按所选流程）' : '选择当前节点（全部流程）'}
          onChange={(v) => {
            const next = v ? String(v) : undefined;
            setCurrentNodeKeyValue(next);
            config.onChange?.(next);
            form?.setFieldsValue?.({ currentNodeKey: next });
            form?.submit?.();
          }}
          style={{ width: '100%' }}
        />
      ),
      search: { transform: (v) => (v ? { currentNodeKey: v } : {}) },
    },
    { title: '当前节点', dataIndex: 'currentNodeName', search: false },
    {
      title: '状态',
      dataIndex: 'status',
      valueType: 'select',
      valueEnum: Object.fromEntries(
        Object.entries(INSTANCE_STATUS).map(([k, v]) => [k, { text: v.text }]),
      ),
      // 后端按 statuses(List) 过滤：单选取的值转换为 statuses（Spring 可绑定单值到 List）
      search: { transform: (v) => (v != null ? { statuses: v } : {}) },
      render: (_, r) => {
        const s = INSTANCE_STATUS[r.status || 0] || { text: '未知', color: 'default' };
        return <Badge status={s.color as any} text={s.text} />;
      },
    },
    {
      title: '紧急度',
      dataIndex: 'urgency',
      valueType: 'select',
      valueEnum: {
        0: { text: '普通' },
        1: { text: '紧急' },
        2: { text: '特急' },
      },
      // 后端筛选字段是 urgent（MonitorInstanceQuery.urgent → wf_instance.urgency），列名与之不同
      search: { transform: (v) => (v != null ? { urgent: v } : {}) },
      render: (_, r) => {
        const u = r.urgency ?? 0;
        if (u === 2) return <Tag color="red">特急</Tag>;
        if (u === 1) return <Tag color="orange">紧急</Tag>;
        return <Tag>普通</Tag>;
      },
    },
    {
      title: '超时',
      dataIndex: 'overdue',
      search: false,
      render: (_, r) =>
        r.overdue ? (
          <Badge status="error" text="超时" />
        ) : (
          <Badge status="default" text="正常" />
        ),
    },
    {
      title: '异常',
      dataIndex: 'anomalyTags',
      search: false,
      render: (_, r) =>
        r.anomalyTags && r.anomalyTags.length ? (
          <Space size={[0, 4]} wrap>
            {r.anomalyTags.map((t: any) => (
              <Tag key={t} color="red">
                {t}
              </Tag>
            ))}
          </Space>
        ) : (
          <Tag color="green">正常</Tag>
        ),
    },
    {
      title: '流程来源',
      dataIndex: 'isTest',
      search: false,
      render: (_, r) =>
        r.isTest === 1 ? (
          <Tag color="purple" title="旧 /formmode/test 入口已废弃，仅保留历史数据">
            历史测试（旧入口已废弃）
          </Tag>
        ) : (
          <Tag>正式发布</Tag>
        ),
    },
    {
      title: '发起时间',
      dataIndex: 'startTime',
      valueType: 'dateTime',
      search: false,
    },
    // ── 仅检索列 ──
    {
      title: '仅超时',
      dataIndex: 'overdueFilter',
      hideInTable: true,
      valueType: 'select',
      fieldProps: {
        options: [
          { label: '全部', value: '' },
          { label: '仅超时', value: 'true' },
        ],
      },
      search: { transform: (v) => (v ? { overdue: true } : {}) },
    },
    {
      title: '异常类型',
      dataIndex: 'anomalyTypesFilter',
      hideInTable: true,
      valueType: 'select',
      fieldProps: { mode: 'multiple', options: ANOMALY_OPTIONS },
      search: { transform: (v) => (v && (v as number[]).length ? { anomalyTypes: (v as number[]).join(',') } : {}) },
    },
    {
      title: '实例来源',
      dataIndex: 'isTestFilter',
      hideInTable: true,
      valueType: 'select',
      fieldProps: {
        options: [
          { label: '全部', value: '' },
          { label: '正式发布', value: 0 },
          { label: '历史测试（旧入口已废弃）', value: 1 },
        ],
      },
      search: { transform: (v) => (v === '' || v == null ? {} : { isTest: Number(v) }) },
    },
    {
      title: '发起时间范围',
      dataIndex: 'timeRange',
      hideInTable: true,
      valueType: 'dateTimeRange',
      search: {
        transform: (v) =>
          v && (v as string[]).length === 2
            ? { beginTime: (v as string[])[0], endTime: (v as string[])[1] }
            : {},
      },
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      render: (_, record) => {
        const running = record.status === 0 || record.status === 4;
        // 归档态（status=1）：归档已删除引擎运行态，回退/收回走「复活」路径
        const archived = record.status === 1;
        // 归档 / 撤回策略（流程级，来自流程设计侧配置；未配置=既有能力保持开启）
        const policy = policyOf(record.defId);
        // 强制动作收进「更多 ▾」下拉，避免按钮过多挤不下；仅管理员可见（委托人只读）
        const menuItems: any[] = [];
        if (canAdmin) {
          if (record.status === 0) {
            menuItems.push({ key: 'stop', label: '暂停' });
          }
          if (record.status === 4) {
            menuItems.push({ key: 'resume', label: '恢复' });
          }
          if (running) {
            // 强制收回：既有能力，按流程级「允许强制收回」裁决
            if (policy.recallEnabled) {
              menuItems.push({ key: 'recall', label: '强制收回' });
            }
            // 回退：既有能力，按流程级「允许监控回退」裁决
            if (policy.rejectEnabled && record.isTest !== 1) {
              menuItems.push({ key: 'reject', label: '回退' });
            }
            // 强制归档：按「允许强制归档」+ 当前节点是否落在「可归档节点范围」内裁决
            if (
              policy.forceArchiveEnabled &&
              isNodeArchiveApplicable(
                { archiveApplicableNodeKeys: policy.archiveApplicableNodeKeys },
                record.currentNodeKey,
              )
            ) {
              menuItems.push({ key: 'archive', label: '强制归档' });
            }
            menuItems.push({ key: 'cancel', label: '终止' });
          }
          // 归档实例：按「归档后允许强制收回 / 允许流程干预」放开（此前该分支只有「强制删除」）
          if (archived) {
            if (policy.recallFromArchiveEnabled) {
              menuItems.push({ key: 'recall', label: '强制收回' });
            }
            if (policy.interveneFromArchiveEnabled && record.isTest !== 1) {
              menuItems.push({ key: 'reject', label: '回退' });
            }
          }
          menuItems.push({ key: 'del', danger: true, label: '强制删除' });
        }
        const actions: React.ReactNode[] = [
          <a key="detail" onClick={() => openDetail(record)}>
            详情
          </a>,
        ];
        if (menuItems.length > 0) {
          actions.push(
            <Dropdown
              key="more"
              menu={{
                items: menuItems,
                onClick: ({ key }) => {
                  switch (key) {
                    case 'stop':
                      return Modal.confirm({ title: '确认暂停该流程？', onOk: () => handleStop(record) });
                    case 'resume':
                      return Modal.confirm({ title: '确认恢复该流程？', onOk: () => handleResume(record) });
                    case 'recall':
                      return handleRecall(record);
                    case 'reject':
                      return handleReject(record);
                    case 'archive':
                      return handleArchive(record);
                    case 'cancel':
                      return handleCancel(record);
                    case 'del':
                      return Modal.confirm({
                        title: '确认强制删除该流程？',
                        content: '逻辑删业务行 + 清引擎运行态 + 清历史，不可恢复。',
                        okText: '确认删除',
                        okButtonProps: { danger: true },
                        onOk: () => handleDelete(record),
                      });
                    default:
                      return undefined;
                  }
                },
              }}
              trigger={['click']}
            >
              <a>更多 ▾</a>
            </Dropdown>,
          );
        }
        return actions;
      },
    },
  ];

  return (
    <PageContainer header={{ title: '流程监控' }}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="发布流程新策略：所有流程先发布，再从「新建流程 / 已发布流程」发起"
        description="旧入口 /formmode/test 已废弃，历史测试数据已清空；Monitor 不再提供历史测试快捷视图与清理入口。"
      />
      {/* 常用筛选标签：快捷视图单选 + 异常类型多选，点击立即查询并高亮 */}
      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'nowrap', overflowX: 'auto' }}>
          <Tag.CheckableTag
            checked={activeQuickView === 'ALL'}
            onChange={() => handleQuickView('ALL')}
          >
            全部
          </Tag.CheckableTag>
          {QUICK_VIEW_OPTIONS.filter((item) => item.value !== 'ALL').map((item) => {
            const countKey = item.value === 'RUNNING'
              ? 'running'
              : item.value === 'OVERDUE'
                ? 'overdue'
                : item.value === 'ANOMALY'
                  ? 'anomalyTotal'
                  : 'testInstances';
            const count = (stats as any)?.[countKey] ?? (anomaly as any)?.[countKey];
            return (
              <Tag.CheckableTag
                key={item.value}
                checked={activeQuickView === item.value}
                onChange={() => handleQuickView(item.value)}
              >
                {item.label}{count != null ? ` (${count})` : ''}
              </Tag.CheckableTag>
            );
          })}
          <span style={{ color: '#999' }}>|</span>
          {ANOMALY_OPTIONS.map((item) => (
            <Tag.CheckableTag
              key={item.value}
              checked={activeAnomalyTypes.includes(item.value)}
              onChange={() => handleAnomalyType(item.value)}
            >
              {item.label} ({(anomaly as any)?.[['businessRowMissing', 'requestIdUnbound', 'deploymentDrift'][item.value - 1]] ?? 0})
            </Tag.CheckableTag>
          ))}
          <Dropdown
            placement="bottomRight"
            menu={{
              items: [
                ...QUICK_VIEW_OPTIONS.map((item) => ({
                  key: `quick-${item.value}`,
                  label: `${activeQuickView === item.value ? '✓ ' : ''}${item.label}`,
                  onClick: () => handleQuickView(item.value),
                })),
                { type: 'divider', key: 'divider' },
                ...ANOMALY_OPTIONS.map((item) => ({
                  key: `anomaly-${item.value}`,
                  label: `${activeAnomalyTypes.includes(item.value) ? '✓ ' : ''}${item.label}`,
                  onClick: () => handleAnomalyType(item.value),
                })),
              ],
            }}
          >
            <Button size="small" type="link">更多 ▾</Button>
          </Dropdown>
          <Button size="small" type="link" onClick={handleClearFilters}>清空筛选</Button>
        </div>
      </Card>
      <Space size={12} wrap style={{ marginBottom: 16 }}>
        <Card size="small" style={{ minWidth: 168 }}>
          <Statistic
            title="引擎对账差异"
            value={anomaly?.ledgerTotalDiff ?? 0}
            suffix={anomaly?.ledgerListenerRegistered ? '（监听已注册）' : '（监听未注册）'}
            valueStyle={{
              fontSize: 20,
              color: (anomaly?.ledgerTotalDiff ?? 0) > 0 ? '#cf1322' : undefined,
            }}
          />
        </Card>
      </Space>

      {/* 统计看板：状态分布 / 超时 / 异常 / 按流程定义分布 / 平均耗时 */}
      <Card
        size="small"
        title="流程统计看板"
        style={{ marginBottom: 16 }}
        extra={(
          <Button type="link" size="small" onClick={() => setStatsDetailOpen((v) => !v)}>
            {statsDetailOpen ? '收起明细' : '展开明细'}
          </Button>
        )}
      >
        <Row gutter={24} style={{ marginBottom: 12 }}>
          <Col><Statistic title="总实例" value={stats?.total ?? 0} /></Col>
          <Col><Statistic title="运行中" value={stats?.running ?? 0} valueStyle={{ color: '#1890ff' }} /></Col>
          <Col><Statistic title="超时" value={stats?.overdue ?? 0} valueStyle={{ color: (stats?.overdue ?? 0) > 0 ? '#cf1322' : undefined }} /></Col>
          <Col><Statistic title="异常" value={stats?.anomalyTotal ?? 0} valueStyle={{ color: (stats?.anomalyTotal ?? 0) > 0 ? '#cf1322' : undefined }} /></Col>
          <Col><Statistic title="平均耗时(分钟)" value={stats?.avgDurationMinutes ?? 0} precision={1} /></Col>
        </Row>
        {statsDetailOpen && (
          <Table
            size="small"
            rowKey="defId"
            pagination={false}
            // 固定高度内部滚动，避免流程定义很多时把下方查询列表挤出可视区
            scroll={{ y: 240 }}
            sticky={{ offsetHeader: 0 }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无统计数据" /> }}
            dataSource={stats?.byDef || []}
            columns={[
              { title: '流程定义', dataIndex: 'defName' },
              { title: '总数', dataIndex: 'count', align: 'right' },
              { title: '运行中', dataIndex: 'running', align: 'right' },
            ]}
          />
        )}
      </Card>

      <div ref={tableWrapRef}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
          <Space size={8}>
            {total > 500 && total <= VIRTUAL_MAX_ROWS && (
              <span style={{ color: '#999', fontSize: 12 }}>数据量较大，可切换高性能模式</span>
            )}
            <Segmented
              size="small"
              value={tableMode}
              disabled={total > VIRTUAL_MAX_ROWS}
              options={[
                { label: '分页模式', value: 'pagination' },
                { label: '高性能模式', value: 'virtual', disabled: total <= 1000 || total > VIRTUAL_MAX_ROWS },
              ]}
              onChange={(value) => {
                const next = value as MonitorMode;
                setSelectedRowKeys([]);
                setTableMode(next);
                actionRef.current?.setPageInfo?.({ current: 1 });
                const query = parseMonitorQuery(searchParams);
                query.current = 1;
                query.mode = next;
                const serialized = serializeMonitorQuery(query);
                if (serialized !== searchParams.toString()) {
                  setSearchParams(serialized, { replace: true });
                }
                actionRef.current?.reload?.();
              }}
            />
          </Space>
        </div>
        <StandardTable<MonitorInstanceItem>
        actionRef={actionRef}
        formRef={formRef}
        rowKey={(r) => r.id || `${r.title}`}
        columns={columns}
        search={{ labelWidth: 'auto' }}
        params={apiParams}
        onSubmit={(values) => {
          if (skipInitialSubmitRef.current) {
            skipInitialSubmitRef.current = false;
            return;
          }
          const normalized = normalizeFormValues({ ...currentFormValues(), ...values });
          // 搜索区有两个超时字段：可见的 overdueFilter 和 ProTable transform 生成的 overdue。
          // 快捷视图切换后前者已清空但后者仍残留 true；以可见字段为准，避免“查询”把旧条件带回。
          const visibleOverdue = formRef.current?.getFieldValue?.('overdueFilter');
          if (visibleOverdue == null || visibleOverdue === '') {
            delete normalized.overdueFilter;
          }
          setApiParams(formValuesToApiParams(normalized));
        }}
        size={tableMode === 'virtual' ? 'small' : undefined}
        virtual={tableMode === 'virtual'}
        sticky={{ offsetHeader: 0 }}
        scroll={{ x: 1200, y: tableBodyHeight }}
        pagination={tableMode === 'virtual' ? false : {
          defaultCurrent: initialQueryRef.current.current,
          defaultPageSize: initialQueryRef.current.pageSize,
          showTotal: (all, range) => `${range[0]}-${range[1]} / 共 ${all} 条`,
        }}
        rowSelection={canAdmin ? { selectedRowKeys, onChange: setSelectedRowKeys } : undefined}
        locale={{
          emptyText: (
            <MonitorEmptyState
              kind={loadError !== 'none' ? loadError : hasActiveMonitorFilter(parseMonitorQuery(searchParams)) ? 'filtered' : 'empty'}
              canAdmin={canAdmin}
              onRefresh={() => actionRef.current?.reload?.()}
              onClear={handleClearFilters}
            />
          ),
        }}
        request={async (params) => {
          const effectiveParams: Record<string, any> = { ...params };
          REQUEST_FILTER_KEYS.forEach((key) => {
            delete effectiveParams[key];
          });
          Object.assign(effectiveParams, apiParams);
          const query = queryFromRequestParams(effectiveParams, tableMode);
          setFormDefId(query.defIds?.join(',') ?? query.defId);
          // 通用浏览按钮为受控组件：URL 恢复 / 快捷标签重置后同步控件显示值
          setDeptId(query.deptId);
          setStarterId(query.starter);
          setCurrentNodeKeyValue(query.currentNodeKey);
          // 快捷标签只改 apiParams，ProTable 表单不会自动跟随；这里按最终查询回填表单，
          // 缺失字段显式置 null，确保 URL 初始化残留的 overdueFilter 等旧值被真正清掉。
          const formValues = toFormInitialValues(query);
          [
            'title', 'defId', 'deptId', 'starter', 'currentNodeKey', 'status',
            'urgency', 'overdueFilter', 'anomalyTypesFilter', 'isTestFilter', 'timeRange',
          ].forEach((key) => {
            if (!(key in formValues)) formValues[key] = null;
          });
          formRef.current?.setFieldsValue(formValues);
          setActiveQuickView(deriveQuickView(query));
          activeAnomalyTypesRef.current = query.anomalyTypes || [];
          setActiveAnomalyTypes(query.anomalyTypes || []);
          setLoadError('none');
          const serialized = serializeMonitorQuery(query);
          if (serialized !== searchParams.toString()) {
            setSearchParams(serialized, { replace: true });
          }
          try {
            const q: any = { ...effectiveParams };
            // 与 URL 同步后再按部门解析 startersStr；部门筛选仍复用既有后端字段
            if (deptId != null) {
              try {
                const uRes: any = await userList({ deptId, current: 1, size: 1000 });
                const records: any[] = (pickPayload(uRes) || {}).records || [];
                const ids = records
                  .map((u: any) => u.id)
                  .filter((v: any) => v != null && v !== '');
                q.startersStr = ids.length ? ids.join(',') : '-1';
              } catch {
                q.startersStr = '-1';
              }
            }

            if (tableMode === 'virtual') {
              const rows: MonitorInstanceItem[] = [];
              let allTotal = 0;
              let current = 1;
              while (rows.length < VIRTUAL_MAX_ROWS) {
                const res: any = await monitorList({ ...q, current, pageSize: VIRTUAL_PAGE_SIZE });
                const page: any = pickPayload(res) || {};
                const list: MonitorInstanceItem[] = Array.isArray(page) ? page : page.records || [];
                allTotal = Array.isArray(page) ? list.length : page.total ?? list.length;
                rows.push(...list);
                if (!list.length || list.length < VIRTUAL_PAGE_SIZE || rows.length >= allTotal) break;
                current += 1;
              }
              if (allTotal > VIRTUAL_MAX_ROWS) {
                message.warning(`数据量 ${allTotal} 条，超过高性能模式上限，仅加载前 ${VIRTUAL_MAX_ROWS} 条`);
              }
              setTotal(allTotal);
              return { data: rows.slice(0, VIRTUAL_MAX_ROWS), success: true, total: Math.min(allTotal, VIRTUAL_MAX_ROWS) };
            }

            const res: any = await monitorList({
              current: params.current,
              pageSize: params.pageSize,
              ...q,
            });
            const page: any = pickPayload(res) || {};
            const list: MonitorInstanceItem[] = Array.isArray(page) ? page : page.records || [];
            const pageTotal = Array.isArray(page) ? list.length : page.total ?? list.length;
            setTotal(pageTotal);
            return {
              data: list,
              success: true,
              total: pageTotal,
            };
          } catch (e: any) {
            setLoadError(loadErrorKind(e));
            setTotal(0);
            return { data: [], success: true, total: 0 };
          }
        }}
        tableAlertOptionRender={({ onCleanSelected }) => (
          <Space>
            {canAdmin && (
              <>
                <a onClick={() => handleBatch('stop', '暂停')}>批量暂停</a>
                <a onClick={() => handleBatch('resume', '恢复')}>批量恢复</a>
                <a onClick={() => handleBatch('recall', '收回')}>批量收回</a>
                <a onClick={() => handleBatch('archive', '归档')}>批量归档</a>
                <a style={{ color: '#ff4d4f' }} onClick={() => handleBatch('delete', '删除')}>
                  批量删除
                </a>
              </>
            )}
            <a onClick={onCleanSelected}>取消选择</a>
          </Space>
        )}
        options={{ reload: true, density: true, setting: true }}
      />
      </div>

      <MonitorDetailDrawer
        open={detailOpen}
        record={detailRecord}
        policy={detailRecord ? policyOf(detailRecord.defId) : undefined}
        onClose={() => setDetailOpen(false)}
        onOperated={() => actionRef.current?.reload()}
      />

      <Modal
        title={opinionTitle}
        open={opinionOpen}
        onOk={() => {
          opinionCb.current?.(opinionVal || undefined, opinionTarget);
          setOpinionOpen(false);
        }}
        onCancel={() => setOpinionOpen(false)}
        okText="确认"
        cancelText="取消"
      >
        {opinionNodes.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ marginBottom: 4 }}>收回至</div>
            <Select
              style={{ width: '100%' }}
              placeholder="选择收回到的节点（默认创建/填单节点）"
              options={opinionNodes}
              value={opinionTarget}
              onChange={setOpinionTarget}
            />
          </div>
        )}
        <Input.TextArea
          rows={3}
          placeholder="办理意见（可选）"
          value={opinionVal}
          onChange={(e) => setOpinionVal(e.target.value)}
        />
      </Modal>
      <RejectNodePicker
        open={rejectOpen}
        candidates={rejectCandidates}
        confirmLoading={rejectLoading}
        onCancel={() => setRejectOpen(false)}
        onOk={handleRejectOk}
      />
    </PageContainer>
  );
};

export default MonitorList;
