import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import NextStepModal from './components/NextStepModal';
import FreeFlowSetModal from './components/FreeFlowSetModal';
import CirculateRetractModal from './components/CirculateRetractModal';
import {
  Alert,
  App,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Modal,
  Radio,
  Space,
  Table,
  Tabs,
  Tag,
  Timeline,
  Tooltip,
  Upload,
} from 'antd';
import { DeploymentUnitOutlined, EllipsisOutlined } from '@ant-design/icons';
import RelatedResources from './RelatedResources';
import FlowOpinionPanel from './components/FlowOpinion';
import OpinionRichTextEditor from './components/FlowOpinion/OpinionRichTextEditor';
import RichTextEditor, {
  RichTextView,
  focusRichText,
  isRichTextEmpty,
} from '@/components/RichTextEditor';
import ApprovalFormRender from '@/pages/FormMode/ExcelDesign/components/ApprovalFormRender';
import { buildSubmitValues, trimValuesToFieldNames } from '@/pages/FormMode/ExcelDesign/utils/collectFieldValues';
// 自定义函数（workflow_formula）：公式结果进入提交载荷时需按表单作用域求值
import { useCustomFunctionResolver } from '@/pages/FormMode/ExcelDesign/utils/customFunctionRuntime';
import { PersonOrgField } from '@/components/FormMode/PersonOrgPicker';
import { fetchUserNames } from '@/components/FormMode/personOrg';
import { MENUS_OPTIONS, resolveMenuAction } from '@/pages/FormMode/WorkflowDesign/wfDict';
import {
  addSignTask,
  approveTask,
  buildActivityColors,
  circulateTask,
  consultReplyTask,
  consultRetractTask,
  consultTask,
  consultTransferTask,
  getConsultStatus,
  setTaskTimeout,
  executeCustomOperation,
  forwardTask,
  freshInstance,
  getInstance,
  getInstanceNodeOperators,
  getLogs,
  getWorkflowTestTodo,
  listCustomOperations,
  listRetractableCirculate,
  listTodo,
  markTaskViewed,
  rejectNodes,
  rejectTask,
  saveFormData,
  submitParticipantOpinion,
  urgeTask,
  validateForm,
  WfProgressView,
} from '@/services/workflow';
import { pickPayload } from '@/utils/utils';
import FlowDiagram from '@/pages/FormMode/Test/components/FlowDiagram';

/**
 * 流程测试页右侧「节点审批情况」面板
 *
 * 按自动测试页右侧：顶部是「节点审批情况：{nodeName}」+ 操作按钮，
 * 其下是节点徽标 + 三个页签：
 *   1. 流程表单：嵌套完整的流程表单（ApprovalFormRender）+ 签字意见；
 *   2. 流程图  ：只读 BPMN 画布（FlowDiagram），按测试结果标记走通/走不通/当前节点；
 *   3. 流程状态：节点经过情况（名称/类型/经过次数/结果）+ 审批记录时间线。
 *
 * 操作按钮按 MENUS_OPTIONS 顺序渲染（前 3 个外露，其余收进「⋯」更多菜单），点击**真实办理**：
 * 通过 GET /task/todo 在本实例找出当前查看节点的待办 taskId 后调用对应接口；
 * 找不到待办时给出提示（测试实例通常已被自动审批到归档，故多数情况下无待办）。
 */

/** 实例状态 0运行中 1通过 2不通过 3撤销 4暂停 */
const INST_STATUS: Record<number, { label: string; color: string }> = {
  0: { label: '运行中', color: 'processing' },
  1: { label: '通过', color: 'success' },
  2: { label: '不通过', color: 'error' },
  3: { label: '撤销', color: 'default' },
  4: { label: '暂停', color: 'warning' },
};

/** 节点类型 0创建 1审批 2提交 3归档 5等待 6自动处理 7网关 */
const NODE_TYPE: Record<number, string> = {
  0: '创建',
  1: '审批',
  2: '提交',
  3: '归档',
  5: '等待',
  6: '自动处理',
  7: '网关',
};

/** 需要填写/选择额外信息的操作（传阅可多人，走多选人员弹窗；附件走上传弹窗） */
// 需弹窗的菜单码从统一映射派生（含 forward/sign/circulate/attach/consult* 及其别名）
const NEED_EXTRA = MENUS_OPTIONS.map((o) => o.value)
  .filter((code) => ['modal', 'alias'].includes(resolveMenuAction(code).kind));

/** 未配置操作菜单时的默认四项（与后端 WfNodeSettingsUtil.DEFAULT_OPERATE_MENUS 一致） */
const DEFAULT_OPERATE_MENUS = ['submit', 'save', 'reject', 'forward'];

/** /fresh 复检超时哨兵：用于区分「超时」与真实业务错误 */
const FRESH_TIMEOUT = '__FRESH_TIMEOUT__';
/** /form/validate 必填复核超时哨兵 */
const VALIDATE_TIMEOUT = '__VALIDATE_TIMEOUT__';

/**
 * 请求超时竞速：超时抛带哨兵的 Error，调用方据此「放行」而非当成业务失败。
 *
 * 只用于**前端兜底校验类**请求（/fresh 新鲜度复检、/form/validate 必填复核）：
 * 它们一旦挂起会永久阻塞写操作，而这二者的权威判定都在后端写接口
 * （approveTask / saveFormData 自身会校验状态与必填），故超时一律放行，
 * 绝不让前端的辅助校验把正常办理卡死。
 */
const withTimeout = (p: Promise<any>, ms: number, sentinel: string): Promise<any> =>
  Promise.race([
    p,
    new Promise<never>((_, rej) => {
      window.setTimeout(() => rej(new Error(sentinel)), ms);
    }),
  ]);

/**
 * 测试态**置灰**的动作（方案 §6.4 **C6** / V7）。
 *
 * 共同点是「会给真实用户产生东西」：转办/转交给真人新建待办、传阅给真人建已办条目、
 * 催办在真人名下写留痕、自定义操作可能写业务表/调外部接口。
 *
 * 测试态**保留按钮位置但禁用**（+ 悬浮说明），使「测试 ↔ 正式」的按钮布局完全一致，
 * 差异只在可用性；后端 C16 亦一律拒绝（绕不过）。
 *
 * 注：「退回」不在本清单 —— 退回是流程测试需要验证的核心路径（后端 C16 明确豁免：
 * 允许执行 + 跳过节点后附加操作 + 留痕记节点接收人），测试与正式同一弹窗同一步骤。
 */
const TEST_BLOCKED_MENUS = [
  'forward', 'forwardRetract', 'circulateRetract', 'transfer', 'deliver', 'sign',
  'circulate', 'circulateFb', 'circulateNoFb',
  'consult', 'consultFb', 'consultNoFb', 'consultReply', 'consultRetract', 'consultTransfer',
  'urge', 'timeoutSet', 'flowSet', 'withdraw', 'submitToReject',
  // 自定义操作按节点配置执行真实动作（可能写业务表/调外部接口），测试域一并置灰
  'custom',
];

/** 测试态置灰按钮的悬浮说明 */
const TEST_BLOCKED_TIP = '测试域不支持：该操作会给真实用户产生待办/留痕，或触发节点后附加操作';

/**
 * 后端返回的过期提示统一措辞（见 WfTaskServiceImpl#staleTaskReason）。
 * 命中即把本页降级为过期态，阻止继续写操作。
 */
const isStaleMsg = (msg?: string) => !!msg && msg.includes('本页已过期');

const menuLabel = (code: string) => MENUS_OPTIONS.find((o) => o.value === code)?.label || code;

/**
 * 人员姓名反查的最大重试轮次（每轮内部还有 fetchUserNames 的 3 次退避重试）。
 * 上限用于后端长期不可用时停止空转，避免请求风暴；后端恢复后重新进入页面即自愈。
 */
const MAX_USER_NAME_RETRY = 5;

/** 流转意见前端增量渲染：每次追加 20 条，距底部 200px 预取下一批 */
const LOG_PAGE_SIZE = 20;
const LOG_PREFETCH_OFFSET = 200;

/** 流转动作（wf_approval_log.log_type，按 WfApprovalLog 常量）→ 展示文案 */
const LOG_ACTION: Record<string, string> = {
  '0': '通过',
  '2': '提交',
  '3': '退回',
  '7': '转发',
  '9': '批注',
  'a': '意见征询',
  'b': '回复',
  'h': '转办',
  's': '督办',
  't': '抄送',
  'w': '抄送收回',
  'y': '批示',
};

export interface InstanceFlowProps {
  /** 19 位雪花实例 ID：务必保持字符串，转 number 会丢精度；预览模式（preview=true）下可省略 */
  instanceId?: string;
  nodeKey?: string;
  /** 流程名称（节点徽标用） */
  defName?: string;
  /** 流程定义 BPMN XML（「流程图」页签用） */
  bpmnXml?: string;
  /** 流程节点清单（测试结果 result.nodes），用于「流程状态」页签 */
  nodes?: any[];
  /** 流程出口清单（result.links / designLinks）：用于推导「当前节点的下一个节点」及其操作者 */
  links?: any[];
  /**
   * 流程实例进度图（四色，纯 ACT_HI）：后端 `GET /instance/{id}/progress` 返回。
   * 一旦传入，流程图页签即按四色（进行中/已完成/已走连线/拒绝点）渲染，覆盖测试态二色。
   * 后端接口待补，契约见 `@/services/workflow` 的 `WfProgressView` / `buildActivityColors`。
   */
  progress?: WfProgressView;
  /**
   * 实例「当前所在节点」Key（流程此刻流转到的节点），与「查看节点」`nodeKey` 解耦。
   *
   * <p>头部「节点审批情况」与流程图高亮都跟随它，不随用户点开查看历史节点而变：
   * 例如流程已走到「业务领导」审批，即便你点开查看更早的「部门经理」表单，
   * 头部仍显示「业务领导（当前操作者：…）」——即「流程流转到哪个操作者」的真实口径。</p>
   */
  currentNodeKey?: string;
  /** 实例「当前所在节点」名称（不传则由 `nodes` 按 `currentNodeKey` 兜底解析；正式态再用渲染包兜底） */
  currentNodeName?: string;
  /**
   * 显式指定待办 ID（生产办理页由 URL 带入）。
   * 不传时按「实例 + 查看节点」自行查待办；会签 / 并行下同一节点有多条待办，
   * 必须由调用方精确指定，否则可能取到别人的那条。
   */
  taskId?: string;
  /** 点流程图节点 → 切换当前查看节点 */
  onSelectNode?: (nodeKey?: string) => void;
  /** 办理成功回调（外层可据此刷新测试记录 / 统计） */
  onOperated?: () => void;
  /**
   * 交互式测试模式：
   *  - 待办查询改走 `GET /test/todo`（is_test=1 的待办不在当前用户 /task/todo 里）；
   *  - 表单按当前节点权限**可编辑**（有待办时），修改值随「提交」下发引擎驱动网关；
   *  - 「提交」改走 `POST /test/step`（后端做节点必填矩阵校验后推进）。
   */
  testMode?: boolean;
  /** 测试实例状态（0运行中 1通过 2不通过 3撤销 4暂停），渲染包未回来时兜底展示 */
  instanceStatus?: number;
  /** 当前节点是否存在待办（有待办即可提交，表单可编辑） */
  hasPending?: boolean;
  /** 测试态「提交」：携带签字意见与当前表单值推进一个节点 */
  onStep?: (payload: { opinion?: string; formData?: Record<string, any> }) => void;
  /** 表单值变化回传（外层据此在「继续测试」时带最新值提交） */
  onValuesChange?: (values: Record<string, any>) => void;
  /** 提交进行中（提交按钮 loading） */
  submitting?: boolean;
  /** 预览模式：不依赖测试实例，仅展示流程表单布局（只读）；用于测试页选好流程/发起人后直接打开表单 */
  preview?: boolean;
  /** 预览模式下的流程定义 ID / 表单 ID（传给 ApprovalFormRender 走 /form/preview） */
  previewDefId?: number | string;
  previewFormId?: number | string;
  /** 内嵌（父页提供外壳与返回）：不再渲染「返回」按钮（与发起页 `!embedded` 口径一致） */
  embedded?: boolean;
  /**
   * 监控只读模式（流程监控详情抽屉，设计 §5.3 / §11.10）：
   * 仍按 instanceId 加载真实实例的表单 / 流程图 / 流转记录，但**隐藏全部办理按钮**
   * （提交/退回/转办/自定义操作等），监管动作由抽屉底部单独提供。
   * 与 `preview` 的区别：preview 会改走 `/form/preview` 不读实例数据，监控详情不能用它。
   */
  readOnly?: boolean;
  /** 被征询人查看流程：只保留外层「提交征询意见」，隐藏普通办理按钮（E9 口径） */
  consultMode?: boolean;
  /** 被征询人场景下宿主任务 ID（供「征询转办」定位待办，不使表单可编辑） */
  consultHostTaskId?: string;
  /** 由外层注入、需要与状态行一起冻结的头部操作（征询回复按钮等） */
  headerExtra?: React.ReactNode;
  /**
   * 是否自由流程（1=自由流程）。「下一步设置 / 流转设定」是自由流程专属控件，
   * 非自由流程不传或传 0 一律隐藏；预览态（preview）与监控只读态（readOnly）同样隐藏。
   */
  isFree?: number | boolean;
  /** 外层自增键：每次办理成功 +1，用于强制本面板重新拉取节点操作者等运行态数据 */
  refreshKey?: number | string;
}

const LimitedLogTimeline: React.FC<{
  logs: any[];
  total: number;
  maxHeight: number;
  emptyText: string;
  compact?: boolean;
  userMap: Record<string, { name: string; desc?: string }>;
  resolveUserName: (id: string | number) => string;
  resolveHandlerNames: (ids?: string) => string;
  onScroll: React.UIEventHandler<HTMLDivElement>;
}> = ({ logs, total, maxHeight, emptyText, compact, userMap, resolveUserName, resolveHandlerNames, onScroll }) => {
  if (total === 0) {
    return (
      <div role="status" style={{ padding: '12px 0' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
      </div>
    );
  }

  const items = logs.map((l: any) => {
    if (compact) {
      return {
        children: (
          <Space size={6} wrap>
            <span style={{ fontWeight: 600 }}>{l.nodeName || l.nodeKey || '-'}</span>
            <RichTextView html={l.opinion} style={{ fontSize: 12, color: '#555', maxWidth: 420 }} />
            <span style={{ color: 'rgba(0,0,0,0.45)' }}>{l.operateTime || ''}</span>
          </Space>
        ),
      };
    }

    const who = l.operatorName?.trim()
      ? l.operatorName
      : String(l.operator) === '0'
        ? '系统'
        : resolveUserName(l.operator || '-');
    const operatorDesc = l.operatorDesc?.trim() || userMap[String(l.operator)]?.desc;
    return {
      children: (
        <div style={{ fontSize: 12 }}>
          <Space size={6} wrap>
            <span style={{ fontWeight: 600 }}>{who}</span>
            {operatorDesc ? (
              <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>{operatorDesc}</span>
            ) : null}
          </Space>
          {l.opinion ? (
            <div style={{ margin: '4px 0', padding: '4px 8px', background: '#e6f4ff', borderRadius: 4, color: '#1677ff' }}>
              <RichTextView html={l.opinion} style={{ fontSize: 12 }} />
            </div>
          ) : null}
          <Space size={6} wrap>
            <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>{l.operateTime || ''}</span>
            <Tag
              color={l.logType === '2' || l.logType === 'b'
                ? 'blue'
                : l.logType === '0'
                  ? 'green'
                  : l.logType === 'a'
                    ? 'gold'
                    : 'default'}
              style={{ marginInlineEnd: 0 }}
            >
              {`${l.nodeName || l.nodeKey || '-'} / ${LOG_ACTION[String(l.logType)] || l.logType || '-'}`}
            </Tag>
          </Space>
          {(() => {
            const receiverNames = l.nextHandlerNames?.trim() || resolveHandlerNames(l.nextHandlerIds);
            return (
              <>
                {receiverNames ? (
                  <div style={{ fontSize: 12, color: '#8c8c8c' }}>接收人：{receiverNames}</div>
                ) : null}
                {l.routeDecision ? (
                  <div style={{ fontSize: 12, color: '#1677ff' }}>路由：{l.routeDecision}</div>
                ) : null}
              </>
            );
          })()}
        </div>
      ),
    };
  });

  return (
    <div>
      <div style={{ maxHeight, overflowY: 'auto' }} onScroll={onScroll}>
        <Timeline items={items} />
      </div>
      <div style={{ fontSize: 12, color: '#999', textAlign: 'center', paddingTop: 4 }}>
        {logs.length < total ? `继续滚动加载（已显示 ${logs.length} / ${total}）` : '已加载全部'}
      </div>
    </div>
  );
};

const InstanceFlowContent: React.FC<InstanceFlowProps> = ({
  instanceId,
  nodeKey,
  defName,
  bpmnXml,
  nodes,
  links,
  progress,
  currentNodeKey,
  currentNodeName,
  onSelectNode,
  onOperated,
  testMode,
  instanceStatus,
  hasPending,
  taskId: taskIdProp,
  onStep,
  onValuesChange,
  submitting,
  preview,
  previewDefId,
  previewFormId,
  embedded,
  readOnly,
  consultMode,
  consultHostTaskId,
  headerExtra,
  refreshKey,
  isFree,
}) => {
  const { message, modal } = App.useApp();
  /** 自由流程专属工具（下一步设置 / 流转设定）：非自由流程、预览、监控只读态一律隐藏 */
  const showFreeFlowTools = !preview && !readOnly && Number(isFree) === 1;
  const [pkg, setPkg] = useState<any>(null);
  // 自定义函数（workflow_formula）：渲染包带 formId（workflow_bill.id），据此按表单作用域加载
  const customFns = useCustomFunctionResolver(pkg?.formId);
  const [tab, setTab] = useState<'form' | 'diagram' | 'status' | 'resource'>('form');
  const [logs, setLogs] = useState<any[]>([]);
  /** nodeKey → 操作者分组（流程图节点「谁批的」+ 悬浮「操作者」面板） */
  const [nodeOps, setNodeOps] = useState<Record<string, any>>({});
  /**
  * 操作人 id → {姓名, 部门/角色}。
  *
  * 人员候选已改为服务端分页，这里不再全量拉取；改为**渲染时按需补查**：
  * 任何位置发现 id 未命中就记入 missedUserIds，下一轮 effect 统一精确查
  * （/user/detail，模块级缓存，重复 id 不再请求）。
  * 历史意见里已离职/禁用的人同样能查到（detail 不按状态过滤）。
  */
  const [userMap, setUserMap] = useState<Record<string, { name: string; desc?: string }>>({});
  /** 流转意见详情抽屉（不跳独立页面，与内嵌面板共用同一份数据） */
  const [opinionDrawerOpen, setOpinionDrawerOpen] = useState(false);
  const missedUserIds = useRef<Set<string>>(new Set());
  /** 每个 id 的重试轮次（配合 MAX_USER_NAME_RETRY 防止后端不可用时无限请求） */
  const userRetryRounds = useRef<Map<string, number>>(new Map());

  /**
   * 卡片头部冻结：操作行贴顶，流程徽标与页签依次贴在它下面。
   * 窄屏时操作行/徽标会换行变高，所以用 ResizeObserver 实测高度写进 CSS 变量，
   * 避免写死 top 后层与层互相遮挡。
   */
  const stickyMainRef = useRef<HTMLDivElement>(null);
  const stickyTagRef = useRef<HTMLElement>(null);
  const stickyShellRef = useRef<HTMLDivElement>(null);
  const [stickyOffsets, setStickyOffsets] = useState({ main: 40, tag: 24, nav: 42 });
  useEffect(() => {
    const main = stickyMainRef.current;
    const tag = stickyTagRef.current;
    const nav = stickyShellRef.current?.querySelector('.ant-tabs-nav');
    if (!main || !tag || !nav) return;
    const update = () =>
      setStickyOffsets({
        main: Math.ceil(main.getBoundingClientRect().height),
        tag: Math.ceil(tag.getBoundingClientRect().height),
        nav: Math.ceil(nav.getBoundingClientRect().height),
      });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(main);
    ro.observe(tag);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (missedUserIds.current.size === 0) return;
    // 只处理还有重试次数的 id（后端长期不可用时停止空转，避免请求风暴）
    const ids = Array.from(missedUserIds.current).filter((id) => {
      if ((userRetryRounds.current.get(id) || 0) >= MAX_USER_NAME_RETRY) return false;
      userRetryRounds.current.set(id, (userRetryRounds.current.get(id) || 0) + 1);
      return true;
    });
    if (ids.length === 0) return;
    fetchUserNames(ids)
      .then((items) => {
        setUserMap((m) => {
          const next = { ...m };
          items.forEach((i) => {
            next[i.id] = { name: i.name, desc: i.desc };
          });
          return next;
        });
        // ⚠️ 只有拿到「真实姓名」才从待查集合移除。
        // 若反查失败返回的是 id 兜底值（name === id），必须留在 missedUserIds 里，
        // 否则 resolveUserName 会把它当成已解析 → 页面永久停留在 id，不再重查。
        items.forEach((i) => {
          if (i.name !== i.id) {
            missedUserIds.current.delete(i.id);
            userRetryRounds.current.delete(i.id);
          }
        });
      })
      .catch(() => {});
  });

  /** 人员ID → 姓名（流程图节点下方「谁批的」与悬浮面板复用同一人员字典） */
  const resolveUserName = useCallback(
    (id: string | number) => {
      const key = String(id);
      const hit = userMap[key]?.name;
      // name===id 是反查失败时的兜底值，不算姓名；未解析时只显示占位符，不回显 ID
      if (hit && hit !== key) return hit;
      if (key && key !== '0' && key !== 'null' && key !== 'undefined' && key !== '-') {
        missedUserIds.current.add(key);
      }
      return '…';
    },
    [userMap],
  );
  /** 兼容旧后端仍下发 nextHandlerIds：只返回已解析姓名，未解析只登记补查并显示占位符，绝不回显 ID */
  const resolveHandlerNames = useCallback(
    (ids?: string) => {
      if (!ids) return '';
      const parts = ids.split(',').map((s) => s.trim()).filter(Boolean);
      const names: string[] = [];
      parts.forEach((id) => {
        const cached = userMap[id]?.name;
        if (cached && cached !== id) {
          names.push(cached);
        } else if (id !== '0' && id !== 'null' && id !== 'undefined') {
          missedUserIds.current.add(id);
        }
      });
      return names.length ? names.join('、') : parts.length ? '…' : '';
    },
    [userMap],
  );

  const [taskId, setTaskId] = useState<string | undefined>();
  const [acting, setActing] = useState(false);
  /**
   * 操作进行中计数（而非布尔）：提交会「同步重入」一次 ——
   * ExcelPreview 校验通过后同步回调 onSubmit → run('submit')，外层此时已走到 return。
   * 若用布尔，外层结束会先把 loading 关掉，导致真正耗时的那段
   * （await /fresh → /form/validate → approveTask）完全没有反馈。
   * 计数归零才复位，重入安全。
   */
  const actingDepth = useRef(0);
  const beginActing = useCallback(() => {
    actingDepth.current += 1;
    setActing(true);
  }, []);
  const endActing = useCallback(() => {
    actingDepth.current = Math.max(0, actingDepth.current - 1);
    if (actingDepth.current === 0) setActing(false);
  }, []);
  const [opinion, setOpinion] = useState('');
  const [opinionResource, setOpinionResource] = useState<any>({});
  /** 测试态手动提交：ExcelPreview 回传的当前表单值（作为流程变量下发引擎） */
  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [modalType, setModalType] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<any>(undefined);
  const [addSignType, setAddSignType] = useState<number>(0);
  const [timeoutDueText, setTimeoutDueText] = useState<string>('');
  const [timeoutOpinion, setTimeoutOpinion] = useState<string>('');
  /** 抄送收回：可收回批次与入口显隐（后端按「本人批次 + 批次节点开启抄送收回」计算） */
  const [retractBatches, setRetractBatches] = useState<any[]>([]);
  const [canRetract, setCanRetract] = useState(false);
  const [retractTick, setRetractTick] = useState(0);

  // ── 界面新鲜度（过期复检）：与「正式办理页」ApprovalPage 同口径 ──
  // 场景：流程被退回 / 被他人流转 / 被撤回 / 已归档，而本页仍按旧节点渲染。
  // 此时继续保存或提交会把过期数据写回，故识别后禁止一切写操作并引导刷新。
  const [stale, setStale] = useState<{ reason: string } | null>(null);
  /** pkg 最新值快照：复检发生在异步回调/定时器里，直接读 state 会拿到闭包旧值 */
  const pkgRef = useRef<any>(null);
  /** 过期标记的同步副本：同一 tick 内多次门禁调用也要立即生效 */
  const staleRef = useRef(false);
  /** 表单渲染句柄：自绘「提交」按钮经它触发表单自身的布局级必填校验（与正式办理页同口径） */
  const formRef = useRef<any>(null);
  /** 提交已通过布局级必填校验（由 ApprovalFormRender.onSubmit 回调置位，避免递归触发校验） */
  const submitAfterValidateRef = useRef(false);
  /** 校验通过时表单回传的最新值（坐标键 + 字段名键），提交时优先用它 */
  const submitValuesRef = useRef<Record<string, any> | null>(null);
  /**
   * 启用范围（比 ApprovalPage 更保守，因本组件可查看任意历史节点）：
   *  · 预览态无实例 → 不启用；
   *  · 测试态由父页按 result/formKey 驱动状态，且测试允许查看任意节点（那不是过期）→ 不启用；
   *  · 必须有 taskId（当前查看节点确有本人名下待办）——无待办时本就禁止写操作，无需复检。
   */
  const staleEnabled = !preview && !testMode && !!taskId;

  /** 标记本页已过期（幂等：保留第一次的原因，避免被后续复检结果覆盖） */
  const markStale = useCallback((reason: string) => {
    staleRef.current = true;
    setStale((prev) => prev || { reason });
  }, []);

  /** 复检节流时间戳：避免「聚焦/可见性事件 + 渲染包回流」被高频触发时，/fresh 被打成死循环 */
  const lastFreshRef = useRef(0);

  /**
   * 界面新鲜度复检：判定交给后端 GET /instance/{id}/fresh（单一权威实现，
   * 并行网关分支安全，不会把并行分支上的合法办理误判为过期），前端只负责拦截与提示。
   */
  const checkFresh = useCallback(async (): Promise<boolean> => {
    if (!instanceId || !staleEnabled) return true;
    if (staleRef.current) return false;
    // 全局节流（1.5s）：点击字段、表单逐字段校验/回流会高频触发 focus / 渲染包回流，
    // 不加保护就会把 /fresh 打成死循环。节流内的重复调用直接放行（以最近一次复检为准），
    // 写操作门禁可接受此短暂时效，正常办理不受影响。
    const now = Date.now();
    if (now - lastFreshRef.current < 1500) return true;
    lastFreshRef.current = now;
    let res: any = null;
    try {
      // 超时竞速（3s）：/fresh 一旦挂起（后端慢 / 网络异常）会永久阻塞提交，
      // 且 setActing 尚未置位时前端零反馈。超时按「未过期」放行 ——
      // 权威判定交给后端写操作守卫（approveTask 自身会校验状态），不会因前端跳过而出错。
      res = await withTimeout(
        freshInstance(instanceId, pkgRef.current?.nodeKey, taskId || undefined),
        3000,
        FRESH_TIMEOUT,
      );
    } catch (e: any) {
      if (e?.message === FRESH_TIMEOUT) {
        // 复检超时：不拦截、不标记过期，放行让提交继续
        return true;
      }
      const msg = e?.msg || e?.message || '';
      if (msg.includes('不存在')) {
        markStale('该流程已不存在（可能已被删除），请关闭本页');
        return false;
      }
      // 网络抖动等无法判定：不拦截，写操作由后端权威守卫兜底，避免误伤正常办理
      return true;
    }
    const p: any = pickPayload(res);
    if (p && p.stale) {
      markStale(p.staleReason || '流程状态已变更，本页已过期');
      return false;
    }
    return true;
  }, [instanceId, taskId, staleEnabled, markStale]);

  /** 写操作前的统一门禁：保存 / 提交 / 退回 / 转办 / 加签 / 催办 一律先过这里 */
  const guardFresh = useCallback(async (): Promise<boolean> => {
    if (!staleEnabled) return true;
    if (staleRef.current) {
      message.error('本页已过期：流程状态已变更，请刷新页面后重新操作');
      return false;
    }
    const ok = await checkFresh();
    if (!ok) {
      message.error('本页已过期：流程状态已变更（可能已回退或被他人流转），请刷新页面后重新操作');
    }
    return ok;
  }, [staleEnabled, checkFresh]);

  /** 统一失败提示：识别后端「本页已过期」并同步把本页降级为过期态 */
  const notifyFail = useCallback(
    (msg: string | undefined, fallback: string) => {
      const text = msg || fallback;
      if (isStaleMsg(text)) markStale(text);
      message.error(text);
    },
    [markStale],
  );

  // pkg 变化时同步快照，供定时器/异步回调里的复检读取
  useEffect(() => {
    pkgRef.current = pkg;
  }, [pkg]);

  // 换了实例或待办 → 解除过期态（新的一次办理起点）
  useEffect(() => {
    staleRef.current = false;
    setStale(null);
  }, [instanceId, taskId]);

  // 渲染包首次就绪 + 待办确定后复检一次：覆盖「用历史任务/旧链接打开」的过期页面
  // （此时渲染包与任务都还查得到，但流程早已不在该节点）。
  // 用 ref 保证「每个（实例, 待办）只复检一次」：pkg 引用每次渲染都是新对象，
  // 若直接依赖 pkg 会让该 effect 随表单回流反复跑 → /fresh 死循环。
  const initCheckedRef = useRef(false);
  useEffect(() => {
    initCheckedRef.current = false;
  }, [instanceId, taskId]);
  useEffect(() => {
    if (!pkg || !staleEnabled || initCheckedRef.current) return;
    initCheckedRef.current = true;
    checkFresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkg, staleEnabled, instanceId, taskId]);

  // 主动识别过期：定时轮询 + 切回标签页/窗口聚焦时复检。
  // 覆盖「用户停在本页期间，流程被他人退回或流转」——界面不会自己更新，
  // 只有主动复检才能及时发现并把页面降级为只读。
  useEffect(() => {
    if (!staleEnabled) return;
    const timer = window.setInterval(() => {
      checkFresh();
    }, 20000);
    const onWake = () => {
      if (document.visibilityState === 'visible') checkFresh();
    };
    // 仅监听 visibilitychange（切回标签页/窗口时复检），去掉 window 'focus'：
    // 'focus' 会在表单逐字段聚焦 / 嵌入式环境反复触发，与 1.5s 节流叠加仍表现为 /fresh 死循环。
    // 空闲过期检测由下方 20s 轮询兜底，不依赖 focus。
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleEnabled]);

  // ── 退回：可退回节点候选 + 「选择退回目标」（与正式办理页 ApprovalPage 同口径）──
  /** 后端返回：type=1 直接退回（退默认/上一节点）；type=2 选择退回节点 */
  const [rejectCandidates, setRejectCandidates] = useState<any>(null);
  /** 用户在弹窗里选中的退回目标节点 key */
  const [rejectTargetKey, setRejectTargetKey] = useState<string | undefined>(undefined);
  /** 退回后再提交的处理方式：1=逐级审批（缺省） 2=直达本节点（按退回设置弹窗） */
  const [rejectResubmitMode, setRejectResubmitMode] = useState<number>(1);
  /** 附件（仅本地暂存；后端持久化接口待接入，与正式办理页同口径） */
  const [fileList, setFileList] = useState<any[]>([]);

  /** 关闭弹窗：一并清掉退回 / 转办 / 加签的临时态 */
  const closeModal = useCallback(() => {
    setModalType(null);
    setAssignee(undefined);
    setRejectCandidates(null);
    setRejectTargetKey(undefined);
    setRejectResubmitMode(1);
  }, []);

  /**
   * 退回：先拉可退回节点候选，拉到才开弹窗（查询失败不开，避免退到未知节点）。
   * 与「正式办理页」同口径：候选为空/失败一律终止。
   */
  const openReject = useCallback(async () => {
    if (!taskId) {
      message.warning('当前实例无该节点待办，无法「退回」');
      return;
    }
    if (!(await guardFresh())) return;
    try {
      const res: any = await rejectNodes(taskId);
      if (res?.success === false) {
        notifyFail(res?.msg, '查询退回节点失败');
        return;
      }
      const data: any = res?.data || {};
      const list: any[] = Array.isArray(data.nodes) ? data.nodes : [];
      setRejectCandidates(data);
      // 「退回设置」弹窗始终展示候选 radio 表；未点选时生效选中 = 默认退回节点
      // （defaultNodeKey），展示态与提交态一致，无需区分 type=1/2 与候选数量
      setRejectTargetKey(undefined);
      setRejectResubmitMode(1);
      setModalType('reject');
    } catch (e: any) {
      message.error(e?.msg || e?.message || '查询退回节点失败');
    }
  }, [taskId, guardFresh, notifyFail]);

  /**
   * 执行节点「自定义操作」：按节点配置走真实动作（可能写业务表 / 调外部接口），
   * 与其余写操作一样先过新鲜度门禁。
   */
  const runCustom = useCallback(
    async (op: any) => {
      if (!instanceId) {
        message.warning('当前实例不可用，无法执行该操作');
        return;
      }
      if (!(await guardFresh())) return;
      setActing(true);
      try {
        // 雪花 ID 按字符串下发，避免 Number() 丢精度（后端 @RequestParam Long 可绑定数字字符串）
        const res: any = await executeCustomOperation(String(op?.id), String(instanceId));
        if (res?.success === false) {
          notifyFail(res?.msg, '执行失败');
          return;
        }
        message.success('自定义操作已执行');
        onOperated?.();
      } catch (e: any) {
        notifyFail(e?.msg || e?.message, '执行失败');
      } finally {
        setActing(false);
      }
    },
    [instanceId, guardFresh, notifyFail, onOperated],
  );

  /** 节点「自定义操作」按钮：allowMenus 显式含 'custom' 时才拉（未启用不请求） */
  const [customOps, setCustomOps] = useState<any[]>([]);
  useEffect(() => {
    if (
      pkg?.defId &&
      pkg?.nodeKey &&
      (pkg.allowMenus || []).map(String).includes('custom')
    ) {
      // 雪花 ID 按字符串下发（后端 @RequestParam Long 可绑定数字字符串）
      listCustomOperations(String(pkg.defId), String(pkg.nodeKey))
        .then((r: any) => setCustomOps(Array.isArray(r?.data) ? r.data : []))
        .catch(() => setCustomOps([]));
    } else {
      setCustomOps([]);
    }
  }, [pkg?.defId, pkg?.nodeKey, pkg?.allowMenus]);

  // 审批记录 + 当前查看节点的待办（实例换了或切换节点都要重取）
  useEffect(() => {
    let alive = true;
    // 无效实例号（null / 0 / 负数，如失败哨兵 -1）一律不请求，直接空转
    if (!instanceId || Number(instanceId) <= 0) return () => {};
    getLogs(instanceId)
      .then((r: any) => {
        const list: any[] = r?.data || [];
        // 倒序（最新在前）：与参照系统一致——刚办完的那条排最上面
        if (alive) setLogs([...list].reverse());
      })
      .catch(() => alive && setLogs([]));
    // 流程图节点「谁批的」+ 悬浮「操作者」分组（已操作/已查看/未操作）
    getInstanceNodeOperators(instanceId)
      .then((r: any) => {
        if (alive) setNodeOps(r?.data || {});
      })
      .catch(() => alive && setNodeOps({}));
    // 测试态走 /test/todo：is_test=1 的待办指派给节点操作者，不在当前登录用户的 /task/todo 里
    const todoReq: Promise<any> = testMode ? getWorkflowTestTodo(instanceId) : listTodo();
    todoReq
      .then((r: any) => {
        const hit = (r?.data || []).find(
          (t: any) =>
            String(t.instId) === String(instanceId) &&
            (!nodeKey || String(t.nodeKey) === String(nodeKey)),
        );
        // 调用方显式给了 taskId（生产办理页 URL 带入）时以它为准：
        // 会签 / 并行下同一节点有多条待办，自行查询可能取到别人的那条。
        if (alive) {
          setTaskId(taskIdProp
            ? String(taskIdProp)
            : consultMode && consultHostTaskId
              ? String(consultHostTaskId)
              : hit ? String(hit.id) : undefined);
        }
        // 测试态：打开该节点表单即视为「已查看」（后端只记首次），
        // 让流程图悬浮「操作者」面板能区分「已查看」与「未操作」
        if (alive && testMode && hit?.id) {
          markTaskViewed(String(hit.id)).catch(() => {
            /* 记录失败不影响查看 */
          });
        }
      })
      .catch(() => alive && setTaskId(undefined));
    return () => {
      alive = false;
    };
  }, [instanceId, nodeKey, testMode, refreshKey]);

  // 抄送收回：按实例查询当前登录用户可收回的抄送批次（不要求当前有待办；流转到下一节点后仍可收回）
  useEffect(() => {
    let alive = true;
    if (!instanceId || preview || testMode) {
      setRetractBatches([]);
      setCanRetract(false);
      return () => { alive = false; };
    }
    listRetractableCirculate(String(instanceId))
      .then((r: any) => {
        if (!alive) return;
        const d = pickPayload(r) || {};
        const list = Array.isArray(d.batches) ? d.batches : [];
        setRetractBatches(list);
        setCanRetract(!!d.canRetract);
      })
      .catch(() => {
        if (!alive) return;
        setRetractBatches([]);
        setCanRetract(false);
      });
    return () => { alive = false; };
  }, [instanceId, preview, testMode, refreshKey, retractTick]);

  // 渲染包未回来时先用测试结果里的节点名兜底，避免头部/徽标短暂显示「-」
  const nodeName =
    pkg?.nodeName ||
    (nodes || []).find((n: any) => String(n.nodeKey) === String(nodeKey))?.nodeName ||
    '-';

  // 头部「节点审批情况」跟随的节点：
  //  - 正式态：引擎当前节点 currentNodeKey（流程流转到哪，不随点开历史节点变）；
  //  - 测试态：用户正在查看/填写的节点 nodeKey（测试逐节点走查，nodeKey 即「当前节点」；
  //    且开始节点被自动完成后引擎停在下一节点，若跟 currentNodeKey 申请人姓名永远出不来）。
  const headerNodeKey = testMode ? nodeKey : currentNodeKey;
  const currentNodeNameResolved =
    (headerNodeKey != null
      ? (nodes || []).find((n: any) => String(n.nodeKey) === String(headerNodeKey))?.nodeName
      : undefined) ||
    (testMode ? undefined : currentNodeName) ||
    (headerNodeKey != null && String(headerNodeKey) === String(nodeKey) ? pkg?.nodeName : undefined) ||
    (headerNodeKey != null ? '-' : nodeName);
  /**
   * 当前节点的「实际办理人」：取实例态 `nodeOps[headerNodeKey]` 的「待办人 → 已操作 → 已查看」回退名单。
   * 这是引擎真正下发的待办办理人，而非节点设计态/测试结果里的候选人；
   * 测试态直接跟「查看节点」走，故开始节点能显示申请人、已办结节点也能显示办理人。
   */
  const currentNodeOperators = useMemo(() => {
    if (headerNodeKey == null) return [] as string[];
    const grp = nodeOps[String(headerNodeKey)] || {};
    // 优先「待办人」（流程此刻流转到谁在办理）；无待办时回退到「已操作 / 已查看」名单，
    // 让开始节点（申请人，已被引擎自动完成 → 落在 handled）与已办结节点也能显示出操作者姓名，
    // 否则这些节点 todo 为空、头部只能退回「测试实例 #id」兜底，看不到是谁在操作。
    const ids: any[] = (grp.todo && grp.todo.length
      ? grp.todo
      : [...(grp.handled || []), ...(grp.viewed || [])]);
    return ids.map((id: any) => resolveUserName(id)).filter(Boolean);
  }, [headerNodeKey, nodeOps, resolveUserName]);

  /**
   * 当前节点的「下一个节点」及其操作者：沿出口（links）找 `fromNodeKey === 当前节点` 的下游节点，
   * 再据节点清单取目标节点的名称与操作者（设计态/测试结果里已解析的候选人）。
   * 用于头部「下个节点：…」，让用户提前看到流程下一步会流转到谁（网关多出口时并列展示）。
   */
  const nextNodes = useMemo(() => {
    if (currentNodeKey == null || !links || !links.length) return [] as any[];
    return (links as any[])
      .filter((l: any) => String(l.fromNodeKey) === String(currentNodeKey) && l.isReject !== 1)
      .map((l: any) => {
        const tk = l.toNodeKey;
        const tn = (nodes || []).find((n: any) => String(n.nodeKey) === String(tk));
        return {
          key: tk,
          name: tn?.nodeName || l.toNodeName || tk,
          ops: (tn?.operators || []).map((o: any) => o.userName).filter(Boolean),
        };
      })
      .filter((n: any) => n.key != null);
  }, [currentNodeKey, links, nodes]);

  /**
   * 表单是否可编辑（同时决定表单读写与「保存」是否可用）：
   *  - 预览（设计态）→ 只读；
   *  - 测试态 → 有测试待办才可编辑（`!hasPending`）；开始节点无待办但需补填，故不能用 `!taskId`；
   *  - 正式态 → **本人在当前节点有待办即可编辑**（`!taskId`）；已办/我的请求查看态无待办 → 只读。
   */
  const formEditable = !preview && !consultMode && (testMode ? !!hasPending : !!taskId);

  /**
   * 签字意见是否必填（按「意见必填」三态，与「正式办理页」同口径）：
   *  never=从不要求 / all=所有操作均必填 / byOperation=仅指定操作必填（如只「退回」必填）。
   *  未配置时回退旧字段 `opinionRequired`（等价于 all）。
   */
  const isOpinionRequired = (op: string): boolean => {
    const mode = pkg?.opinionMustInput;
    if (mode === 'all') return true;
    if (mode === 'byOperation') {
      return (pkg?.opinionMustInputOperations || []).map(String).includes(op);
    }
    return !!pkg?.opinionRequired;
  };

  // 操作菜单：与发起页 `Start.tsx#menuAllowed` 同口径，避免"同一流程两边按钮不一样"：
  //   - 渲染包未回来（pkg 为空）→ 一个都不给，避免闪出不该有的按钮；
  //   - 未配置（allowMenusUnset 或 allowMenus 为 null）→ 按默认四项（提交/保存/退回/转发）开放；
  //   - 配置过 → 只给集合内的动作（空数组 = 全部禁用）。
  // allowMenusUnset 仅兼容旧响应；遇到 true 也不再回退成 MENUS_OPTIONS 全量。
  // 测试态**不再过滤菜单**（改为置灰）：集合与正式完全一致，隔离动作在渲染时禁用并给悬浮说明。
  // 「保存」是固有能力（与发起页 `canSave = !!def.formId` 口径一致，不看节点「操作菜单」开关）：
  // 只要当前可编辑就补上，否则节点菜单没勾「保存」时办理/测试页会缺「保存」按钮。
  const menus = useMemo(() => {
    if (!pkg) return [];
    const all = MENUS_OPTIONS.map((o) => String(o.value));
    // 'custom' 不渲染成通用按钮（点了只会提示"暂未接入"），改由下方 customOps 渲染真实按钮
    const menusUnset = pkg.allowMenusUnset === true || pkg.allowMenus == null;
    let allowed = (
      menusUnset ? DEFAULT_OPERATE_MENUS : all.filter((c) => (pkg.allowMenus || []).map(String).includes(c))
    ).filter((c) => c !== 'custom');
    // 抄送收回（对齐 E9 转发收回）：
    //  - forwardRetract 为兼容别名，统一归一为 circulateRetract 显示「抄送收回」；
    //  - 入口显隐由后端 canRetract 决定（本人发出的未收回批次 + 批次所在节点勾选了抄送收回），
    //    不依赖当前渲染节点的 allowMenus —— 发起人审批完流转到下一节点后仍能收回，与 E9 一致。
    allowed = allowed.filter((c) => c !== 'forwardRetract' && c !== 'circulateRetract');
    // 创建节点(nodeType=0)：按「正式发起页」开始节点的操作集 —— 仅 提交/保存/打印/填写意见/附件。
    // 退回/转发/转办/加签/传阅/征询/催办等在第一个节点无意义（无上游可退回，且发起页本就不给这些），
    // 测试页与正式页在开始节点保持菜单完全一致，避免出现「开始节点却显示退回」的差异。
    const atStartNode = (nodes || []).some(
      (n: any) => String(n.nodeKey) === String(nodeKey) && n.nodeType === 0,
    );
    if (atStartNode) {
      allowed = allowed.filter((c) => ['submit', 'save', 'print', 'opinion', 'attach'].includes(c));
    }
    // 抄送收回是「收回本人历史动作」：只要后端判定可收回（批次节点已开启抄送收回），
    // 即便当前查看的是历史节点/只读页也应显示，故在节点白名单过滤之后统一补入。
    if (canRetract && !consultMode) {
      allowed.push('circulateRetract');
    }
    // 被征询人：普通办理按钮（提交/退回/转办…）一律收起，只留只读辅助动作与「征询转办」；
    // 回复入口由外层 StartFlow 的「提交征询意见」按钮提供（E9 口径）。
    if (consultMode) {
      return allowed.filter((c) => ['print', 'opinion', 'attach', 'consultTransfer'].includes(c));
    }
    // 「征询转办」是被征询人的动作（后端校验当前用户存在待回复征询），宿主办理人不可用
    allowed = allowed.filter((c) => c !== 'consultTransfer');
    // 仅「本人可操作节点」展示写操作（提交/退回/转发/转办/加签/传阅/催办…）：
    // 正式态=当前节点有待办(taskId)、测试态=有待办(hasPending)，或测试态开始节点（申请人补填后提交）。
    // 查看无待办的其它节点（历史节点 / 他人节点）只保留 打印 / 填写意见 / 附件 等只读辅助动作，
    // 避免出现「当前节点不是我操作的却显示提交」的错位。
    const canOperate = formEditable || (testMode && atStartNode);
    if (!canOperate) {
      // 抄送收回是「收回自己历史动作」，不要求当前有待办（只读查看页也要显示），对齐 E9
      allowed = allowed.filter((c) => ['print', 'opinion', 'attach', 'circulateRetract'].includes(c));
    }
    if (formEditable && !allowed.includes('save')) {
      const i = allowed.indexOf('submit');
      return i >= 0
        ? [...allowed.slice(0, i + 1), 'save', ...allowed.slice(i + 1)]
        : ['save', ...allowed];
    }
    return allowed;
  }, [pkg, formEditable, nodes, nodeKey, testMode, consultMode, canRetract]);

  /**
   * E9 第二套菜单（其他流程参与人）：按当前登录人的 operatorType 过滤。
   * 与办理人菜单（menus）正交——接收人 readOnly 时依然能看到自己被授权的批注/回复/批示。
   */
  const participantMenus = useMemo(() => {
    const ot = pkg?.participantOperatorType;
    if (ot == null || !pkg?.participantMenus?.length) return [];
    return pkg.participantMenus.filter((m: any) => Number(m.operatorType) === Number(ot));
  }, [pkg]);
  const [participantMenu, setParticipantMenu] = useState<any>(null);
  const [participantOpinion, setParticipantOpinion] = useState('');

  /** 流程图标记：nodeKey -> 状态（1走通 2走不通） */
  const nodeStatusMap = useMemo(() => {
    const m: Record<string, number> = {};
    (nodes || []).forEach((n: any) => {
      if (n?.nodeKey != null) m[String(n.nodeKey)] = n.status;
    });
    return m;
  }, [nodes]);

  /**
   * 当前查看的是否「开始节点（申请人，nodeType=0）」。
   * 它已被引擎在发起时自动完成、不生成待办（taskId 为空），但测试时它才是起点表单：
   * 在它上面填值点「提交」＝按申请人提交推进实例（后端 step() 用提交值做开始节点必填校验）。
   */
  const viewingStartNode = useMemo(
    () => (nodes || []).some((n: any) => String(n.nodeKey) === String(nodeKey) && n.nodeType === 0),
    [nodes, nodeKey],
  );

  /**
   * 操作成功后的收尾。
   *
   * <p>默认清掉 taskId（提交/退回/转办/收回等会推进流程或换人，本页任务已失效）。
   * 但「催办 / 超时设置 / 征询回复 / 征询收回」是<b>非推进型</b>操作：任务仍归我办理，
   * 清掉 taskId 会让菜单过滤误判为"无待办"→ 写操作按钮全部消失，用户以为点了没反应。
   * 这类操作传 keepTask=true，只提示 + 刷新进度，保留当前任务继续办理。</p>
   */
  const afterOperate = (label: string, keepTask = false) => {
    message.success(`已${label}`);
    if (!keepTask) {
      setTaskId(undefined);
    }
    onOperated?.();
  };

  /** 关闭当前标签页（非新标签打开时回退为返回上一页）——与发起页 `closeTab` 同口径 */
  const closeTab = () => {
    if (window.opener) {
      window.close();
    } else if (window.history.length > 1) {
      window.history.back();
    }
  };

  /** 点击操作按钮：有待办则真实办理，否则提示（实际动作；入口见下方 `run`，由它统一管 loading） */
  const runOperation = async (code: string) => {
    if (code === 'print') {
      // 用打印布局（layouttype=4）打开打印预览弹窗，取不到布局时由组件回退显示布局
      if (formRef.current?.print) {
        formRef.current.print();
      } else {
        window.print();
      }
      return;
    }
    if (code === 'opinion') {
      focusRichText('flow-form-opinion');
      return;
    }
    // 注：attach 已纳入 NEED_EXTRA（走上传弹窗），此处不再提前拦截
    // 测试态兜底拦截（菜单已不渲染这些按钮，这里是防御：避免任何路径绕过 UI 触发）
    if (testMode && TEST_BLOCKED_MENUS.includes(code)) {
      message.info(`流程测试不支持「${menuLabel(code)}」：该操作会给真实用户产生任务或留痕`);
      return;
    }
    // 测试态「提交」：走 POST /test/step —— 后端按当前节点待办推进，
    // 并把用户当前表单值作为流程变量下发引擎（驱动后续排他网关按真实条件选分支）
    if (testMode && code === 'submit') {
      if (!hasPending) {
        message.warning('当前节点无待办，无法提交（可切换节点查看，或点「开始自动测试」）');
        return;
      }
      if (isOpinionRequired('submit') && isRichTextEmpty(opinion)) {
        message.warning('当前节点要求填写签字意见，无法提交');
        return;
      }
      // 与「发起页 / 办理页」同口径：坐标键（Excel 布局回显用）+ 字段名键
      // （出口条件 UEL ${字段名} 用）一并下发，避免手动测试填了值却走不到对应分支。
      let layout: any = null;
      try {
        layout = pkg?.layoutJson ? JSON.parse(pkg.layoutJson) : null;
      } catch {
        layout = null;
      }
      onStep?.({ opinion, formData: buildSubmitValues(layout, formValues, customFns) });
      return;
    }
    // 抄送收回：历史动作，不要求当前有待办（只读查看页也可用），打开专用多选批次弹窗
    if (code === 'circulateRetract') {
      if (!instanceId) {
        message.warning('当前实例不可用，无法收回抄送');
        return;
      }
      setModalType('circulateRetract');
      return;
    }
    if (NEED_EXTRA.includes(code)) {
      if (!taskId) {
        message.warning(`当前实例无该节点待办，无法「${menuLabel(code)}」`);
        return;
      }
      setAssignee(undefined);
      setModalType(code);
      return;
    }

    // 保存（只存不流转）：与「正式办理页」同口径走 `/form/save` —— 写业务行 + 同步节点快照，
    // 不改任务状态、不推进引擎。注意：保存**不需要待办**，故必须放在 `!taskId` 校验之前。
    if (code === 'save') {
      if (!instanceId) {
        message.warning('当前实例不可用，无法保存');
        return;
      }
      if (!(await guardFresh())) return;
      setActing(true);
      try {
        // defId/formId/dataId 从实例取（`/form/save` 只认 formId|defId）
        const inst: any = pickPayload(await getInstance(instanceId));
        let layout: any = null;
        try {
          layout = pkg?.layoutJson ? JSON.parse(pkg.layoutJson) : null;
        } catch {
          layout = null;
        }
        const res: any = await saveFormData({
          instanceId,
          nodeKey,
          taskId,
          defId: inst?.defId,
          formId: inst?.formId,
          dataId: inst?.dataId,
          // 与提交同口径：坐标键（布局回显）+ 字段名键（出口条件）
          fieldValues: buildSubmitValues(layout, formValues, customFns),
        });
        if (res?.success === false) {
          message.error(res?.msg || '保存失败');
          return;
        }
        message.success('已保存（未流转）');
      } catch (e: any) {
        message.error(e?.msg || '保存失败');
      } finally {
        setActing(false);
      }
      return;
    }

    if (!taskId) {
      message.warning(`当前实例无该节点待办，无法「${menuLabel(code)}」`);
      return;
    }
    // 写操作统一门禁：本页已过期（流程已回退/被他人流转/已归档）则中断，绝不写回过期数据
    console.log('[WF] before guardFresh (/fresh 复检)');
    const freshOk = await guardFresh();
    console.log('[WF] after guardFresh:', freshOk);
    if (!freshOk) {
      // 内层校验后重入路径若在此失败，必须复位标志，否则下次点击跳过校验
      submitAfterValidateRef.current = false;
      return;
    }
    // 退回：需先拉可退回节点候选、由用户选目标节点，故单独分支（不走下面的直接办理）
    if (code === 'reject') {
      await openReject();
      return;
    }
    // 提交：先走表单自身的布局级必填校验（会标红并提示具体缺失字段名）。
    // 校验通过由 ApprovalFormRender.onSubmit 回调再次进入本函数（submitAfterValidateRef 置位）。
    if (code === 'submit' && formRef.current && !submitAfterValidateRef.current) {
      console.log('[WF] 触发表单布局级校验 (formRef.submit → handleSubmit)');
      submitAfterValidateRef.current = true;
      // ExcelPreview.handleSubmit 是同步的：校验通过会同步回调 onSubmit → run('submit')。
      // ⚠️ 绝不在 submit() 返回后「同步」复位 submitAfterValidateRef：
      // submit() 触发的 run('submit') 是 async，会在 await guardFresh() 处挂起让出，
      // 若此处同步复位，内层异步 runOperation 醒来读到 false → 再次进入本分支 → 无限递归。
      // 复位统一放到下方「真实写操作」入口（仅重入路径带 true 到达），见 912 行附近。
      formRef.current.submit();
      console.log('[WF] 表单校验同步返回（ref 不在此复位，交由写操作入口复位）');
      return;
    }
    // 走到这里说明本调用跳过了上面的校验分支（非 submit / 已是校验后重入）。
    // 防御性复位：内层重入若在此前的分支提前 return，也会在此清零。
    submitAfterValidateRef.current = false;
    // 本页已接入的写操作：提交 / 退回 / 催办 / 征询回复 / 征询收回 / 超时设置。
    // 其余菜单码（转办/转交/传阅/意见征询…）走上面的 NEED_EXTRA 弹窗分支；
    // 真正没实现的（flowSet/submitToReject 等）**绝不能兜底成「催办」**。
    const kind = resolveMenuAction(code).kind;
    if (kind !== 'direct') {
      message.info(`「${menuLabel(code)}」在办理页暂未接入，请在正式流程中使用`);
      return;
    }
    // 征询回复 / 收回 / 超时设置：无需选人弹窗，直接执行
    if (code === 'consultReply' || code === 'consultRetract' || code === 'timeoutSet') {
      if (!taskId) {
        message.warning(`当前实例无该节点待办，无法「${menuLabel(code)}」`);
        return;
      }
      // 外层 run() 已 beginActing/endActing，这里不再重复置位
      try {
        if (code === 'consultReply') {
          if (isOpinionRequired('consultReply') && isRichTextEmpty(opinion)) {
            message.warning('请填写征询回复意见');
            return;
          }
          await consultReplyTask(taskId, { opinion });
        } else if (code === 'consultRetract') {
          await consultRetractTask(taskId);
        } else {
          setModalType('timeoutSet');
          return; // 超时设置走下方弹窗
        }
        // 征询回复/收回均不推进宿主任务，保留 taskId（否则写操作按钮消失）
        afterOperate(menuLabel(code), true);
      } catch (e: any) {
        notifyFail(e?.msg || e?.message, `${menuLabel(code)}失败`);
      }
      return;
    }
    if ((code === 'submit' || code === 'reject') && isOpinionRequired(code) && isRichTextEmpty(opinion)) {
      message.warning(`当前节点要求填写签字意见，无法「${menuLabel(code)}」`);
      return;
    }
    // 与「测试态提交 / 保存」同口径：坐标键（布局回显）+ 字段名键（出口条件 UEL ${字段名}）
    // 一并作为流程变量下发；否则表单值传不到引擎，排他网关会走错分支。
    let layout: any = null;
    try {
      layout = pkg?.layoutJson ? JSON.parse(pkg.layoutJson) : null;
    } catch {
      layout = null;
    }
    // 优先用「校验通过时回传的最新值」，其次才是 onChange 累积的 formValues
    const submitValues = submitValuesRef.current || formValues;
    const variables: Record<string, any> = {
      ...trimValuesToFieldNames(pkg?.dataJson || {}, pkg?.fieldNames),
      ...buildSubmitValues(layout, submitValues, customFns),
    };
    // 提交前：服务端按节点必填矩阵复核（前端校验不可信，与「正式办理页」同口径）。
    // 布局级必填已由 ExcelPreview 提交时校验，这里补「字段权限=必填」那一层。
    if (code === 'submit') {
      try {
        const vres: any = await withTimeout(
          validateForm({
            instanceId,
            defId: pkg?.defId,
            nodeKey: nodeKey || pkg?.nodeKey,
            formData: variables,
          }),
          5000,
          VALIDATE_TIMEOUT,
        );
        if (vres?.success === false) {
          notifyFail(vres?.msg, '服务端必填校验未通过');
          submitAfterValidateRef.current = false;
          return;
        }
      } catch (e: any) {
        const vmsg = e?.msg || e?.message || '';
        // 复核超时：不拦截、放行（继续往下走 approveTask）。
        // ⚠️ 此处绝不能 return —— return 会中断整个提交流程。
        // 权威必填判定由后端 approveTask 守卫兜底，超时放行不会写出不合法数据。
        const isTimeout = e?.message === VALIDATE_TIMEOUT;
        // 明确是必填 / 过期问题时拦截；其余异常（含超时）交给 approveTask 的后端守卫兜底，避免误伤正常办理
        if (!isTimeout && /必填|过期/.test(vmsg)) {
          notifyFail(vmsg, '服务端必填校验未通过');
          submitAfterValidateRef.current = false;
          return;
        }
      }
    }
    // 走到真实写操作：这是 submitAfterValidateRef 唯一的「正常」复位点。
    // 只有「提交校验通过后重入」的内层 run 会带着 true 到达这里；
    // 退回 / 催办分支不会置位该标志（保持 false），复位为 no-op。
    // 复位后，下一次真正的点击才会重新走上面的表单校验分支。
    submitAfterValidateRef.current = false;
    console.log('[WF] before 写操作(approve/reject/urge), code=', code);
    setActing(true);
    try {
      // 提交前先落库：approve 只把 variables 注入引擎，不写业务表/快照/明细表。
      // 这里沿用「保存」按钮的同一条 /form/save 链路，把主表、detailRows 和当前节点快照同步好，
      // 后续节点后动作（如 travel_finance_ledger init/recalc）才能从快照读到本次填写的明细。
      if (code === 'submit' && !testMode && taskId) {
        const inst: any = pickPayload(await getInstance(instanceId)) || {};
        const saved: any = await saveFormData({
          instanceId,
          nodeKey,
          taskId,
          defId: inst.defId || pkg?.defId,
          formId: inst.formId || pkg?.formId,
          dataId: inst.dataId || pkg?.dataId,
          fieldValues: variables,
        });
        if (saved?.success === false) {
          message.error(saved?.msg || '表单保存失败，已取消提交');
          return;
        }
      }
      const res: any =
        code === 'submit'
          ? await approveTask(taskId, { opinion, variables, opinionResource })
          : code === 'reject'
            ? await rejectTask(taskId, { opinion })
            : await urgeTask(taskId, { opinion });
      console.log('[WF] 写操作返回 success=', res?.success, 'msg=', res?.msg);
      if (res?.success === false) {
        message.error(res?.msg || '操作失败');
        return;
      }
      console.log('[WF] 即将 afterOperate');
      // 催办不推进流程、任务仍归我办理 → 保留 taskId，否则菜单会被过滤成只读、按钮消失
      afterOperate(menuLabel(code), code === 'urge');
      // 与「正式办理页」同口径：提交 / 退回后关闭页签（加签 / 传阅 / 催办 / 附件留在原页继续操作）。
      // 仅非内嵌时自动关闭 —— 内嵌时本组件是宿主页面的一部分，关页会把宿主页面一起关掉。
      const shouldClose = !embedded && (code === 'submit' || code === 'reject');
      const doClose = () => {
        if (shouldClose) window.setTimeout(() => closeTab(), 800);
      };

      // 后端非阻断「配置提示」：例如出口条件引用的字段未随表单提交下发、已按默认值兜底。
      // 流程已提交成功（不能回滚），但提示必须让办理人看清 —— 若用 toast，会被紧随其后的
      // success toast 顶掉、又被 800ms 后的 closeTab 卸载页面，表现为「一闪而过」。
      // 因此改用模态框卡住：用户点「我知道了」之后才关页，点「留在本页」则保留页面便于核对配置。
      const tip = code === 'submit' && typeof res?.msg === 'string' && res.msg.includes('配置提示')
        ? String(res.msg)
        : '';
      if (tip) {
        // 后端 msg 形如「审批完成（配置提示：A；请检查…；B；请检查…）」，剥掉外壳后按「；」拆条；
        // 每个字段都带一份「请检查①②③」是重复的，过滤后统一在底部提示一次
        const tipBody = tip.replace(/^.*?（配置提示：/, '').replace(/）\s*$/, '');
        const items = tipBody.split(/；+/).map((s) => s.trim())
          .filter((s) => s && !/^请检查[：:]/.test(s));
        modal.confirm({
          title: '提交成功，但有配置提示需要确认',
          width: 640,
          okText: '我知道了，关闭页面',
          cancelText: '留在本页',
          content: (
            <div style={{ maxHeight: 320, overflow: 'auto', lineHeight: '22px' }}>
              <div style={{ marginBottom: 8 }}>
                流程已按当前配置继续流转，但以下条件变量未随表单提交下发，
                <b>已按默认值 0 参与条件判断</b>，审批路径可能与预期不符：
              </div>
              <ul style={{ margin: '0 0 8px', paddingLeft: 20 }}>
                {items.map((s) => (
                  <li key={s} style={{ marginBottom: 6 }}>{s}</li>
                ))}
              </ul>
              <div style={{ color: 'var(--th-text-tertiary, #888)', fontSize: 12 }}>
                请管理员检查：①字段是否已在表单中配置 ②是否设为必填 ③出口条件引用的字段名是否正确；
                修正后重新发起流程。点「留在本页」可就地核对。
              </div>
            </div>
          ),
          onOk: doClose,
          // 留在本页：不关页，方便就地核对字段配置；流程已提交成功，无需再提示
          onCancel: () => { /* 留在本页 */ },
        });
      } else {
        doClose();
      }
    } catch (e: any) {
      message.error(e?.msg || '操作失败');
    } finally {
      setActing(false);
    }
  };

  /**
   * 统一入口：点击即置 loading（beginActing），全部结束才复位（endActing）。
   * 这样「提交前 await /fresh、/form/validate」期间也有转圈反馈，
   * 不会再出现「点了完全没反应」。重入安全（见 actingDepth 注释）。
   */
  const run = async (code: string) => {
    console.log('[WF] run 进入:', code);
    beginActing();
    try {
      await runOperation(code);
      console.log('[WF] runOperation 完成:', code);
    } finally {
      console.log('[WF] run finally endActing:', code);
      endActing();
    }
  };

  const handleModalOk = async () => {
    if (!taskId) return;
    // 测试态防御：弹窗路径同样拦截（正常不会打开，因按钮已不渲染）
    if (testMode && modalType && TEST_BLOCKED_MENUS.includes(modalType)) {
      message.info('流程测试不支持该操作：会给真实用户产生任务或留痕');
      return;
    }
    // 超时设置：到期时间留空=清除；实例级覆盖设计期规则
    if (modalType === 'timeoutSet') {
      const text = (timeoutDueText || '').trim();
      // 后端 @JsonFormat(pattern="yyyy-MM-dd HH:mm:ss")，按此格式下发（不要 toISOString）
      let dueTime: string | undefined;
      if (text) {
        const d = new Date(text.replace(' ', 'T'));
        if (Number.isNaN(d.getTime())) {
          message.warning('到期时间格式不正确，请用 YYYY-MM-DD HH:mm');
          return;
        }
        const pad = (n: number) => String(n).padStart(2, '0');
        dueTime = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
          + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      }
      try {
        await setTaskTimeout(taskId, { dueTime, opinion: timeoutOpinion });
        closeModal();
        setTimeoutDueText('');
        setTimeoutOpinion('');
        // 超时设置不推进流程，保留 taskId 让办理人继续操作
        afterOperate(dueTime ? '设置超时' : '清除超时', true);
      } catch (e: any) {
        notifyFail(e?.msg || e?.message, '超时设置失败');
      }
      return;
    }
    // 退回：目标节点已在弹窗里选好（单候选则自动取默认节点），不需要选人员
    if (modalType === 'reject') {
      if (!(await guardFresh())) return;
      if (isOpinionRequired('reject') && isRichTextEmpty(opinion)) {
        message.warning('当前节点要求填写签字意见，无法「退回」');
        return;
      }
      const list: any[] = Array.isArray(rejectCandidates?.nodes) ? rejectCandidates.nodes : [];
      // 弹窗为 radio 选择表，未点选时以「默认退回节点」为生效选中（与展示态一致）
      const effKey = rejectTargetKey ?? rejectCandidates?.defaultNodeKey ?? list[0]?.nodeKey;
      if (list.length > 0 && !effKey) {
        message.warning('请选择退回节点');
        return;
      }
      // ⚠️ type=2 时后端无条件要求 targetNodeKey（rejectType==2 且无目标直接抛错）；
      //    type=1 显式带上用户所选节点同样合法（后端校验目标在可退回集合内）。
      const target = list.length > 0 ? effKey : undefined;
      setActing(true);
      try {
        const res: any = await rejectTask(taskId, {
          opinion,
          targetNodeKey: target,
          // 退回后再提交的处理方式：1 逐级审批 / 2 直达本节点（后端 reject 写引擎标记，
          // 退回目标节点重新提交时消费，跳过中间节点直达本次执行退回的节点）
          resubmitMode: rejectResubmitMode,
        });
        if (res?.success === false) {
          notifyFail(res?.msg, '退回失败');
          return;
        }
        closeModal();
        afterOperate('退回');
      } catch (e: any) {
        notifyFail(e?.msg || e?.message, '退回失败');
      } finally {
        setActing(false);
      }
      return;
    }
    // 附件：暂仅本地选择（后端持久化接口待接入），确定即收进本次附件列表
    if (modalType === 'attach') {
      closeModal();
      return;
    }
    if (!assignee) {
      message.warning(`请选择${modalType === 'circulate' ? '传阅人' : '人员'}`);
      return;
    }
    if (!(await guardFresh())) return;
    setActing(true);
    try {
      // ⚠️ assignee 是 19 位雪花 ID **字符串**（PersonOrgField 回传 id 串）：
      //   绝不能 Number() 转换 —— JS Number 只有 16 位有效精度，会指派到另一个人。
      //   后端 DTO 是 Long，Jackson 能把数字字符串正确反序列化为 Long，故按字符串下发。
      // 传阅可多选：PersonOrgField 回传逗号 id 串，拆成数组下发。
      // 保持字符串不转 Number —— 19 位雪花 ID 转 Number 会丢精度、传阅给错误的人。
      const assignees = String(assignee)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      // 别名归一：transfer/deliver 与 forward 同义
      const effectiveCode = resolveMenuAction(modalType || '').action;
      const isConsultSend = ['consult', 'consultFb', 'consultNoFb'].includes(effectiveCode);
      const res: any =
        effectiveCode === 'circulate'
          ? await circulateTask(taskId, { opinion, assignees })
          : isConsultSend
            ? await consultTask(taskId, {
                assignees,
                opinion,
                // E9 consultFb/NoFb 成对按钮 → needwfback=1/0；consult 默认需反馈
                needFeedback: effectiveCode !== 'consultNoFb',
              })
            : effectiveCode === 'consultTransfer'
              ? await consultTransferTask(taskId, { assignee: String(assignee), opinion })
              : effectiveCode === 'forward'
                ? await forwardTask(taskId, { opinion, assignee: String(assignee) })
                : await addSignTask(taskId, {
                    opinion,
                    assignee: String(assignee),
                    addSignType,
                  });
      if (res?.success === false) {
        message.error(res?.msg || '操作失败');
        return;
      }
      afterOperate(menuLabel(modalType || ''));
      // 转办后关闭页签（与正式办理页同口径）；加签 / 传阅留在原页继续操作。
      // 仅非内嵌时关闭（内嵌时关页会连宿主页面一起关掉）。
      if (!embedded && modalType === 'forward') {
        window.setTimeout(() => closeTab(), 800);
      }
      setModalType(null);
    } catch (e: any) {
      message.error(e?.msg || '操作失败');
    } finally {
      setActing(false);
    }
  };

  const runMenu = (code: string) => () => run(code);

  const menuBtn = (code: string) => {
    // 测试态：保留按钮位置但置灰（隔离动作），并给悬浮说明 —— 使「测试 ↔ 正式」按钮布局一致
    const blocked = testMode && TEST_BLOCKED_MENUS.includes(code);
    const btn = (
      <Button
        key={code}
        size="small"
        type={code === 'submit' ? 'primary' : 'default'}
        danger={code === 'reject'}
        disabled={blocked}
        loading={code === 'submit' && (acting || !!submitting)}
        onClick={runMenu(code)}
      >
        {menuLabel(code)}
      </Button>
    );
    // 禁用按钮自身不派发鼠标事件，用 span 包裹让 Tooltip 生效
    return blocked ? (
      <Tooltip key={code} title={TEST_BLOCKED_TIP}>
        <span style={{ display: 'inline-block', cursor: 'not-allowed' }}>{btn}</span>
      </Tooltip>
    ) : (
      btn
    );
  };

  // 前 3 个外露，其余收进「⋯」更多菜单（按表单右上角的紧凑按钮栏）
  const inlineMenus = menus.slice(0, 3);
  const moreMenus = menus.slice(3);

  // 渲染包未回来时用测试结果里的实例状态兜底
  const effectiveInstStatus = pkg?.instanceStatus ?? instanceStatus;
  const statusCfg = effectiveInstStatus != null ? INST_STATUS[effectiveInstStatus] : undefined;

  /**
   * 意见显示范围（节点「意见显示设置」）：
   *  all=全部可见（缺省） / none=全不可见 / list=仅 opinionViewNodeKeys 内节点可见。
   */
  const visibleLogs = useMemo(() => {
    const mode = pkg?.opinionViewMode || 'all';
    if (mode === 'none') return [];
    if (mode === 'list') {
      const keys: string[] = (pkg?.opinionViewNodeKeys || []).map(String);
      return logs.filter((l: any) => keys.includes(String(l.nodeKey)));
    }
    return logs;
  }, [logs, pkg?.opinionViewMode, pkg?.opinionViewNodeKeys]);

  const [visibleLogCount, setVisibleLogCount] = useState(LOG_PAGE_SIZE);
  const logLoadingMoreRef = useRef(false);

  useEffect(() => {
    setVisibleLogCount(LOG_PAGE_SIZE);
  }, [instanceId, logs, pkg?.opinionViewMode, pkg?.opinionViewNodeKeys]);

  const handleLogScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (visibleLogCount >= visibleLogs.length || logLoadingMoreRef.current) return;
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > LOG_PREFETCH_OFFSET) return;
      logLoadingMoreRef.current = true;
      setVisibleLogCount((count) => Math.min(count + LOG_PAGE_SIZE, visibleLogs.length));
      setTimeout(() => {
        logLoadingMoreRef.current = false;
      }, 0);
    },
    [visibleLogCount, visibleLogs.length],
  );

  const limitedLogs = useMemo(
    () => visibleLogs.slice(0, visibleLogCount),
    [visibleLogs, visibleLogCount],
  );

  const statusColumns = [
    {
      title: '节点名称',
      dataIndex: 'nodeName',
      width: 160,
      render: (v: string, r: any) => v || r.nodeKey,
      ellipsis: true,
    },
    { title: '类型', dataIndex: 'nodeType', width: 80, render: (v: number) => NODE_TYPE[v] ?? v },
    { title: '经过次数', dataIndex: 'passTimes', width: 80 },
    {
      title: '结果',
      dataIndex: 'status',
      width: 90,
      render: (v: number) =>
        v === 1 ? (
          <Tag color="green">走通</Tag>
        ) : v === 2 ? (
          <Tag color="red">走不通</Tag>
        ) : (
          <Tag>未走到</Tag>
        ),
    },
  ];

  return (
    <div>
      <style>{`
        .wf-instance-sticky-tag {
          position: sticky;
          top: var(--wf-main-h, 40px);
          z-index: 28;
          margin: 0 -8px;
          padding: 2px 8px;
          background: #fff;
        }
        .wf-instance-sticky-shell .ant-tabs-nav {
          position: sticky;
          top: calc(var(--wf-main-h, 40px) + var(--wf-tag-h, 24px));
          z-index: 27;
          margin-bottom: 0;
          padding-top: 4px;
          background: #fff;
          box-shadow: 0 1px 0 #f0f0f0;
        }
      `}</style>
      {/* ⓪ 过期横幅：流程已回退 / 节点已变更 / 任务已办结，但界面未刷新时置顶告警。
          具体指引由后端 staleReason 按场景给出，此处只说明「写操作已停用」并给刷新入口。 */}
      {stale && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="流程状态已变更，本页已过期"
          description={`${stale.reason}。为避免把过期数据写回，本页的保存/提交/退回等操作已停用。`}
          action={
            <Button size="small" type="primary" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
          }
        />
      )}
      {/* 冻结区整块白底背板：即使某层贴顶边界出现 1px 缝隙，也不会透出下方表单内容 */}
      <div
        aria-hidden="true"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 25,
          height: stickyOffsets.main + stickyOffsets.tag + stickyOffsets.nav,
          marginBottom: -(stickyOffsets.main + stickyOffsets.tag + stickyOffsets.nav),
          background: '#fff',
          pointerEvents: 'none',
        }}
      />
      {/* ① 节点审批情况栏 + 操作按钮 */}
      <div
        ref={stickyMainRef}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          margin: '0 -8px',
          padding: '8px',
          position: 'sticky',
          top: 0,
          zIndex: 30,
          background: '#fff',
          borderBottom: '1px solid #f0f0f0',
        }}
      >
        <Space size={8} wrap>
          <span style={{ fontSize: 13 }}>
            节点审批情况：
            <span style={{ fontWeight: 600 }}>{currentNodeNameResolved}</span>
            {currentNodeOperators.length > 0 ? (
              <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginLeft: 8 }}>
                （当前操作者：{currentNodeOperators.join('、')}）
              </span>
            ) : testMode && instanceId ? (
              // 当前节点未解析出待办人时的兜底（仅测试域实例）：让测试页仍能对上具体实例
              <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginLeft: 8 }}>
                （测试实例 #{instanceId}）
              </span>
            ) : null}
            {nextNodes.length > 0 && (
              <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginLeft: 12 }}>
                下个节点：
                {nextNodes.map((n: any, i: number) => (
                  <span key={String(n.key)}>
                    {i > 0 ? '；' : ''}
                    <span style={{ fontWeight: 600 }}>{n.name}</span>
                    {n.ops.length > 0
                      ? `（操作者：${n.ops.join('、')}）`
                      : '（未配置操作者）'}
                  </span>
                ))}
              </span>
            )}
          </span>
          {statusCfg && <Tag color={statusCfg.color}>{statusCfg.label}</Tag>}
          {preview && <Tag color="default">预览</Tag>}
          {!taskId && menus.length > 0 && !preview && (
            <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
              {testMode
                ? viewingStartNode
                  ? '开始节点（申请人）表单：填写后点「提交」，即按申请人提交推进到下一节点'
                  : hasPending
                    ? '当前查看的节点无待办；「提交」作用于实例当前待办节点（可用「查看节点」切换）'
                    : '当前节点无待办（可切换节点查看，或点「开始自动测试」）'
                : '当前节点无待办（实例已归档），按钮不可执行'}
            </span>
          )}
          {preview && (
            <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
              设计态预览（只读，不创建测试实例）
            </span>
          )}
        </Space>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
          {headerExtra}
          {!preview && !readOnly && (
            <Space size={6} wrap>
              {/* 过期页面：操作按钮整体停用，只保留「刷新页面」（与顶部横幅同一处理） */}
              {stale ? (
                <Button size="small" type="primary" onClick={() => window.location.reload()}>
                  刷新页面
                </Button>
              ) : (
                <>
                  {inlineMenus.map(menuBtn)}
                  {moreMenus.length > 0 && (
                    <Dropdown
                      menu={{
                        items: moreMenus.map((c) => {
                          const blocked = testMode && TEST_BLOCKED_MENUS.includes(c);
                          return {
                            key: c,
                            label: blocked ? `${menuLabel(c)}（测试域不支持）` : menuLabel(c),
                            disabled: blocked,
                          };
                        }),
                        onClick: ({ key }) => run(key),
                      }}
                    >
                      <Button size="small" icon={<EllipsisOutlined />} />
                    </Dropdown>
                  )}
                </>
              )}
              {/* 节点「自定义操作」按钮：由后端配置驱动；测试域置灰（TEST_BLOCKED_MENUS 含 custom） */}
              {customOps.map((op: any) => {
                const blocked = !!testMode;
                const btn = (
                  <Button key={op.id} size="small" disabled={blocked} onClick={() => runCustom(op)}>
                    {op.name || op.label || '自定义操作'}
                  </Button>
                );
                return blocked ? (
                  <Tooltip key={op.id} title={TEST_BLOCKED_TIP}>
                    <span style={{ display: 'inline-block', cursor: 'not-allowed' }}>{btn}</span>
                  </Tooltip>
                ) : (
                  btn
                );
              })}
              {/* 返回：非内嵌时显示（内嵌由父页统一提供）——与发起页 `!embedded` 口径一致 */}
              {!embedded && (
                <Button size="small" onClick={closeTab}>
                  返回
                </Button>
              )}
            </Space>
          )}
        </div>
      </div>

      {/* E9 第二套菜单：其他流程参与人（抄送/传阅/征询接收人）的批注/回复/批示，
          独立于 readOnly 按钮栏——接收人只读表单时依然能提交自己的意见 */}
      {participantMenus.length > 0 && (
        <div style={{ margin: '8px 0' }}>
          <Space size={6} wrap>
            <Tag color="gold">接收人操作</Tag>
            {participantMenus.map((m: any) => (
              <Button
                key={m.key}
                size="small"
                onClick={() => {
                  setParticipantMenu(m);
                  setParticipantOpinion(m.defaultSign || '');
                }}
              >
                {m.name || m.key}
              </Button>
            ))}
          </Space>
        </div>
      )}
      <Modal
        title={participantMenu?.name || '接收人意见'}
        open={!!participantMenu}
        onCancel={() => setParticipantMenu(null)}
        onOk={async () => {
          if (!participantMenu || !participantOpinion.trim()) {
            message.warning('请填写意见内容');
            return;
          }
          try {
            const res = await submitParticipantOpinion({
              instId: instanceId!,
              nodeKey: nodeKey || '',
              operatorType: Number(pkg?.participantOperatorType),
              menu: participantMenu.key,
              opinion: participantOpinion,
              feedbackChoice: Number(participantMenu.feedbackControl) === 2 ? 0 : undefined,
            });
            if (res?.success !== false) {
              message.success('已提交');
              setParticipantMenu(null);
              setParticipantOpinion('');
              freshInstance?.();
            }
          } catch (e: any) {
            message.error(e?.message || '提交失败');
          }
        }}
        okText="提交"
        cancelText="取消"
      >
        <Input.TextArea
          rows={4}
          value={participantOpinion}
          placeholder="请输入批注/回复/批示内容"
          onChange={(e) => setParticipantOpinion(e.target.value)}
        />
      </Modal>

      {/* ② 节点徽标 + 流程表单 / 流程图 / 流程状态 */}
      <div
        ref={stickyShellRef}
        className="wf-instance-sticky-shell"
        style={{
          border: '1px solid #f0f0f0',
          borderRadius: 6,
          padding: '4px 8px 0',
          ['--wf-main-h' as any]: `${stickyOffsets.main}px`,
          ['--wf-tag-h' as any]: `${stickyOffsets.tag}px`,
        }}
      >
        <div ref={stickyTagRef as any} className="wf-instance-sticky-tag">
          <Tag icon={<DeploymentUnitOutlined />} color="blue" style={{ marginInlineEnd: 0 }}>
            {defName || '流程'}·{nodeName}
          </Tag>
        </div>
        <Tabs
          size="small"
          activeKey={tab}
          onChange={(v) => setTab(v as 'form' | 'diagram' | 'status' | 'resource')}
          style={{ marginBottom: 0 }}
          items={[
            {
              key: 'form',
              label: '流程表单',
              children: (
                <div>
                  <ApprovalFormRender
                    ref={formRef}
                    testMode={testMode}
                    defId={preview ? previewDefId : pkg?.defId}
                    instanceId={preview ? undefined : instanceId}
                    previewDefId={preview ? previewDefId : undefined}
                    previewFormId={preview ? previewFormId : undefined}
                    nodeKey={nodeKey}
                    hideHeader
                    /* 可编辑性见上方 `formEditable` 的三条口径；
                       页面已过期时强制只读：表单按「原节点」渲染的字段权限已不适用于当前节点 */
                    readOnly={!formEditable || !!stale}
                    onPackage={setPkg}
                    // 始终回传当前值：测试态手动提交、办理态「保存」都要用它（原先仅测试态接线，导致办理态保存拿不到值）
                    onValuesChange={(v) => {
                      setFormValues(v || {});
                      // ExcelPreview 回吐的是坐标键（{sheetId}__{row}__{col}）。
                      // 测试页「继续测试」链接直接把本回调的值作为 /test/step 的 formData 提交，
                      // 坐标键在后端按字段名校验/入引擎全都对不上（必填全报缺、网关取不到值）——
                      // 故此处统一经 buildSubmitValues 转成字段名键再回传（内部提交不受影响，
                      // 仍用本组件内部的 setFormValues 原始坐标键做布局回显与校验）。
                      let layout: any = null;
                      try {
                        layout = pkg?.layoutJson ? JSON.parse(pkg.layoutJson) : null;
                      } catch {
                        layout = null;
                      }
                      onValuesChange?.(buildSubmitValues(layout, v || {}, customFns));
                    }}
                    // 布局级必填校验通过后才真正提交（缺失字段已由 ExcelPreview 标红并提示字段名）
                    onSubmit={(vals: Record<string, any>, fieldValues: Record<string, any>) => {
                      console.log('[WF] 表单校验回调 onSubmit(内层 run 触发): 进入');
                      submitValuesRef.current = { ...(vals || {}), ...(fieldValues || {}) };
                      submitAfterValidateRef.current = true;
                      run('submit');
                    }}
                  />
                  {/* 签字意见固定在流程表单最下方（按流程处理页） */}
                  {/* 签字意见：受节点「签字意见设置」约束 ——
                      hideArea=整块不显示；hideInput=仅隐藏输入框（历史意见仍见下方「流转意见」） */}
                  {!preview &&
                    !pkg?.opinionHideArea &&
                    menus.some((c) =>
                      ['submit', 'reject', 'forward', 'sign', 'urge',
                        'consult', 'consultFb', 'consultNoFb', 'consultReply', 'consultTransfer'].includes(c),
                    ) && (
                      <div id="flow-form-opinion" style={{ margin: '12px 0 4px' }}>
                        <div style={{ fontSize: 13, marginBottom: 4 }}>签字意见</div>
                        {/* 签字意见统一用富文本（与系统其余审批入口一致） */}
                        {!pkg?.opinionHideInput && (
                          <OpinionRichTextEditor
                            height={220}
                            value={opinion}
                            onChange={setOpinion}
                            resource={opinionResource}
                            onResourceChange={setOpinionResource}
                            placeholder={
                              isOpinionRequired('submit')
                                ? '请填写签字意见（必填）'
                                : '签字意见（可选）'
                            }
                          />
                        )}
                      </div>
                    )}
                  {/* 流转意见：本实例全部节点的审批/流转记录。
                      切到下一节点（或归档节点）后即能看到上一节点的流转意见（按处理页）。 */}
                  {/* 意见显示范围：none=整块不展示 */}
                  {pkg?.opinionViewMode !== 'none' && (
                    <div style={{ marginTop: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>流转意见</span>
                        <Button
                          type="link"
                          size="small"
                          style={{ fontSize: 12, height: 24, padding: '0 4px' }}
                          onClick={() => setOpinionDrawerOpen(true)}
                        >
                          查看全部
                        </Button>
                      </div>
                      <FlowOpinionPanel
                        instanceId={instanceId}
                        logs={limitedLogs}
                        total={visibleLogs.length}
                        maxHeight={360}
                        emptyText="暂无流转记录"
                        opinionDisplay={pkg?.opinionDisplay as any}
                        userMap={userMap}
                        resolveUserName={resolveUserName}
                        resolveHandlerNames={resolveHandlerNames}
                        onScroll={handleLogScroll}
                        onSelectNode={onSelectNode}
                      />
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'diagram',
              label: '流程图',
              children: (
                <div style={{ padding: '4px 0 8px' }}>
                  {bpmnXml || progress?.bpmnXml ? (
                    <FlowDiagram
                      bpmnXml={progress?.bpmnXml ?? bpmnXml}
                      nodeStatus={progress ? undefined : nodeStatusMap}
                      currentNodeKey={currentNodeKey ?? nodeKey}
                      activityColors={progress ? buildActivityColors(progress) : undefined}
                      instanceStatus={progress?.instanceStatus}
                      nodeOperators={nodeOps}
                      resolveUserName={resolveUserName}
                      onSelectNode={onSelectNode}
                      height={420}
                    />
                  ) : (
                    <span style={{ color: 'rgba(0,0,0,0.45)' }}>暂无流程图（该流程未保存 BPMN）</span>
                  )}
                </div>
              ),
            },
            {
              key: 'status',
              label: '流程状态',
              children: (
                <div style={{ padding: '4px 0 8px' }}>
                  <Table
                    size="small"
                    rowKey={(r: any) => r.nodeKey}
                    pagination={false}
                    dataSource={nodes || []}
                    columns={statusColumns as any}
                  />
                  <div style={{ marginTop: 12, maxHeight: 200, overflow: 'auto', fontSize: 12 }}>
                    <FlowOpinionPanel
                      instanceId={instanceId}
                      logs={limitedLogs}
                      total={visibleLogs.length}
                      maxHeight={200}
                      emptyText="暂无审批记录"
                      compact
                      opinionDisplay={pkg?.opinionDisplay as any}
                      userMap={userMap}
                      resolveUserName={resolveUserName}
                      resolveHandlerNames={resolveHandlerNames}
                      onScroll={handleLogScroll}
                      onSelectNode={onSelectNode}
                    />
                  </div>
                </div>
              ),
            },
            // 相关资源：**实例存在才显示**（按requestid>0 才渲染该页签）。
            // 内容由后端按「资源类表单字段」从业务数据抽取（相关流程/相关文档/附件），只读汇总。
            ...(instanceId
              ? [
                  {
                    key: 'resource',
                    label: '相关资源',
                    children: <RelatedResources instanceId={String(instanceId)} />,
                  },
                ]
              : []),
          ]}
        />
      </div>

      <CirculateRetractModal
        open={modalType === 'circulateRetract'}
        instanceId={instanceId ? String(instanceId) : undefined}
        batches={retractBatches}
        onClose={closeModal}
        onSuccess={() => {
          // 刷新可收回列表 + 日志/流程状态（onOperated 由外层自增 refreshKey）
          setRetractTick((t) => t + 1);
          onOperated?.();
        }}
      />

      <Modal
        title={modalType === 'reject' ? '退回设置' : modalType ? menuLabel(modalType) : ''}
        open={!!modalType && modalType !== 'circulateRetract'}
        okText={modalType === 'reject' ? '确定' : 'OK'}
        onOk={handleModalOk}
        confirmLoading={acting}
        onCancel={closeModal}
        destroyOnHidden
      >
        {modalType === 'reject' ? (
          <>
            {/* 请选择退回节点：radio 表格（节点名称 / 操作者），按「退回设置」弹窗。
                未点选时生效选中 = 后端默认退回节点（defaultNodeKey），与展示态保持一致。 */}
            <div style={{ marginBottom: 8 }}>请选择退回节点</div>
            {(rejectCandidates?.nodes?.length || 0) > 0 ? (
              <Radio.Group
                style={{ width: '100%' }}
                value={
                  rejectTargetKey ??
                  rejectCandidates?.defaultNodeKey ??
                  rejectCandidates?.nodes?.[0]?.nodeKey
                }
                onChange={(e) => setRejectTargetKey(e.target.value)}
              >
                <div
                  style={{
                    display: 'flex',
                    background: '#fafafa',
                    padding: '6px 12px',
                    borderRadius: 4,
                    color: 'rgba(0,0,0,0.65)',
                  }}
                >
                  <div style={{ flex: 1 }}>节点名称</div>
                  <div style={{ flex: 1 }}>操作者</div>
                </div>
                {(rejectCandidates?.nodes || []).map((n: any) => (
                  <div
                    key={n.nodeKey}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 12px',
                      cursor: 'pointer',
                      borderBottom: '1px solid #f5f5f5',
                    }}
                  >
                    <Radio value={n.nodeKey} style={{ marginRight: 0 }} />
                    <span style={{ flex: 1 }}>
                      {n.nodeName || n.nodeKey}
                      {/* 后端无「是否发起人」标记，靠 nodeType=0 派生（与正式办理页同口径） */}
                      {n.nodeType === 0 ? '（退回发起人）' : ''}
                    </span>
                    <span style={{ flex: 1, color: '#1677ff' }}>{n.operators || '-'}</span>
                  </div>
                ))}
              </Radio.Group>
            ) : (
              <div>
                确认退回？流程将回退到上一节点（或节点配置的默认退回节点），并保持流程继续运行。
              </div>
            )}
            {/* 退回后再提交的处理方式（按）：逐级审批=重新按顺序经过各节点；
                直达本节点=重新提交时跳过中间节点，直接回到本次执行退回的节点 */}
            <div style={{ margin: '16px 0 8px' }}>退回后再提交的处理方式</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ color: 'rgba(0,0,0,0.45)' }}>请选择：</span>
              <Radio.Group
                value={rejectResubmitMode}
                onChange={(e) => setRejectResubmitMode(e.target.value)}
              >
                <Radio value={1}>逐级审批</Radio>
                <Radio value={2}>直达本节点</Radio>
              </Radio.Group>
            </div>
          </>
        ) : modalType === 'timeoutSet' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div style={{ marginBottom: 6 }}>到期时间（留空=清除超时）</div>
              <Input
                placeholder="如 2026-12-31 18:00"
                value={timeoutDueText}
                onChange={(e) => setTimeoutDueText(e.target.value)}
              />
            </div>
            <div>
              <div style={{ marginBottom: 6 }}>设置说明</div>
              <Input
                placeholder="可选：设置原因/说明"
                value={timeoutOpinion}
                onChange={(e) => setTimeoutOpinion(e.target.value)}
              />
            </div>
            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
              实例级设置覆盖设计期 BPMN 超时规则，但不写回设计期配置。
            </div>
          </div>
        ) : modalType === 'attach' ? (
          <>
            <Upload
              multiple
              fileList={fileList}
              beforeUpload={() => false}
              onChange={({ fileList: fl }) => setFileList(fl)}
            >
              <Button size="small">选择文件</Button>
            </Upload>
            <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginTop: 8 }}>
              附件仅本地暂存，持久化接口待接入（与正式办理页同口径）
            </div>
          </>
        ) : (
          <>
            <div style={{ marginBottom: 12 }}>
              <div style={{ marginBottom: 6 }}>
                {resolveMenuAction(modalType || '').action === 'forward'
                  ? '转办人'
                  : modalType === 'circulate'
                    ? '转发/抄送人（可多选）'
                    : modalType === 'consultTransfer'
                      ? '征询转办目标人'
                      : modalType && modalType.startsWith('consult')
                        ? '被征询人（可多选）'
                        : '加签人'}
              </div>
              <PersonOrgField
                browserType={1}
                multiple={modalType === 'circulate' || (modalType || '').startsWith('consult')}
                value={assignee}
                onChange={(v: any) => setAssignee(v || undefined)}
                placeholder={modalType === 'circulate' ? '选择转发/抄送人'
                  : modalType && modalType.startsWith('consult') ? '选择被征询人' : '选择人员'}
              />
            </div>
            {modalType === 'sign' && (
              <Radio.Group value={addSignType} onChange={(e) => setAddSignType(e.target.value)}>
                <Radio value={0}>前加签</Radio>
                <Radio value={1}>后加签</Radio>
              </Radio.Group>
            )}
          </>
        )}
      </Modal>

      {/* 仅自由流程显示：下一步设置（提交时自选节点/办理人）与流转设定（按本次单据编排步骤）。
          非自由流程 / 预览 / 监控只读态一律隐藏，避免普通流程误显自由流程控件。 */}
      {showFreeFlowTools && (
        <>
          <Space style={{ marginTop: 12 }} wrap>
            <Button onClick={() => setModalType('nextStep')} disabled={!taskId}>
              下一步设置
            </Button>
            <Button onClick={() => setModalType('freeFlowSet')} disabled={!instanceId}>
              流转设定
            </Button>
          </Space>
          <NextStepModal
            open={modalType === 'nextStep'}
            taskId={taskId ? String(taskId) : undefined}
            opinion={opinion}
            onClose={closeModal}
          />
          <FreeFlowSetModal
            open={modalType === 'freeFlowSet'}
            instId={instanceId ? String(instanceId) : undefined}
            onClose={closeModal}
          />
        </>
      )}
      {/* 流转意见详情抽屉：复用内嵌面板同一份数据（visibleLogs / userMap / opinionDisplay），
          不跳独立页面；maxHeight=60vh 便于长记录滚动查看。 */}
      <Drawer
        title="流转意见详情"
        open={opinionDrawerOpen}
        onClose={() => setOpinionDrawerOpen(false)}
        width={720}
        destroyOnHidden
      >
        <FlowOpinionPanel
          instanceId={instanceId}
          logs={limitedLogs}
          total={visibleLogs.length}
          maxHeight={600}
          emptyText="暂无流转记录"
          opinionDisplay={pkg?.opinionDisplay as any}
          userMap={userMap}
          resolveUserName={resolveUserName}
          resolveHandlerNames={resolveHandlerNames}
          onScroll={handleLogScroll}
          onSelectNode={(key) => {
            onSelectNode?.(key);
            setOpinionDrawerOpen(false);
          }}
        />
      </Drawer>
    </div>
  );
};

const InstanceFlow: React.FC<InstanceFlowProps> = (props) => (
  <App>
    <InstanceFlowContent {...props} />
  </App>
);

export default InstanceFlow;
