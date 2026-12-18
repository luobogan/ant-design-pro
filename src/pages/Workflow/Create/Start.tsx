import { PageContainer } from '@ant-design/pro-components';
import { useModel } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Dropdown,
  Empty,
  Result,
  Modal,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RichTextEditor, { focusRichText, isRichTextEmpty } from '@/components/RichTextEditor';
import { PermissionButton } from '@/components/PermissionButton';
import { usePageButtons } from '@/hooks/usePageButtons';
import { useProcessRuntimeSettings } from '@/pages/FormMode/WorkflowDesign/settings/useProcessRuntimeSettings';
import ExcelPreview from '@/pages/FormMode/ExcelDesign/components/ExcelPreview';
import type { NodePermissionResolver } from '@/pages/FormMode/ExcelDesign/components/ExcelPreview';
import { buildSubmitValues, trimValuesToFieldNames } from '@/pages/FormMode/ExcelDesign/utils/collectFieldValues';
// 自定义函数（workflow_formula）：公式结果进入提交载荷时需按表单作用域求值
import { useCustomFunctionResolver } from '@/pages/FormMode/ExcelDesign/utils/customFunctionRuntime';
import FlowDiagram from '@/pages/FormMode/Test/components/FlowDiagram';
import InstanceFlow from './InstanceFlow';
import OpinionRichTextEditor from './components/FlowOpinion/OpinionRichTextEditor';
import RelatedResources from './RelatedResources';
import { MENUS_OPTIONS } from '@/pages/FormMode/WorkflowDesign/wfDict';
import {
  consultReplyTask,
  getBpmn,
  getConsultStatus,
  getDefinition,
  getInstance,
  getInstanceProgress,
  getSnapshot,
  listNodes,
  renderForm,
  renderFormPreview,
  saveDraft,
  startInstance,
  startWorkflowTest,
  validateForm,
} from '@/services/workflow';
import type { WfProcessDefinition, WfProcessNode, WfProgressView } from '@/services/workflow';
import { pickPayload } from '@/utils/utils';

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

/** 发起页「⋯ 更多」里支持的动作（其余操作菜单项在发起环节不适用） */
const MORE_MENUS = ['print', 'opinion', 'attach'];

/** 未配置操作菜单时的默认四项（与后端 WfNodeSettingsUtil.DEFAULT_OPERATE_MENUS 一致） */
const DEFAULT_OPERATE_MENUS = ['submit', 'save', 'reject', 'forward'];

/**
 * L3 运行时自检（规范 §2-L3）：把后端返回的三个标志翻译成人话。
 *
 * 取值：1 正常 / 0 异常 / undefined|null = 未自检（存量实例，不提示，避免误报）。
 */
const collectSelfCheckWarnings = (inst: any): string[] => {
  const warns: string[] = [];
  if (inst?.businessRowReady === 0) {
    warns.push('业务数据行未创建成功（本次用了占位 dataId）：业务表里查不到这张单，请检查表单服务。');
  }
  if (inst?.requestIdBound === 0) {
    warns.push('业务行 request_id 未回填：流程与单据的双向反查会断，请检查表单服务。');
  }
  if (inst?.engineDeploymentMatched === 0) {
    warns.push('引擎最新部署与本流程的正式部署不一致（可能被测试部署顶替）：请在流程设计器重新发布一次。');
  }
  return warns;
};

/**
 * 发起流程页（独立页：无 ProLayout 左侧菜单；菜单驱动路由 code=workflow_create_start）。
 *
 * 布局按「流程处理（新建）」页 / 参考图：
 *   ┌ 流程节点：{流程名}-{节点名}   [流程表单 | 流程图 | 流程状态]         [提交] [返回] [⋯]
 *   ├ 表单：审批态渲染包 `GET /form/preview`（布局 layoutJson + 节点字段权限）→ ExcelPreview 可编辑
 *   └ 底部：签字意见（富文本，随发起写入流转意见第一条）
 */
/**
 * 发起页支持被「内嵌」复用（方案 §7 统一入口 —— 测试与正式发布共用同一套渲染与提交语义）。
 *
 * <p>两种用法：</p>
 * <ul>
 *   <li><b>独立路由</b> `/workflow/create/start?defId=xxx`：不传 props，走 URL 参数 + `prod` 模式（行为不变）；</li>
 *   <li><b>内嵌</b>（如流程测试页的「节点审批情况」）：传 {@link StartFlowProps}，由父组件给定
 *       `defId` / `nodeKey` / `mode`，**提交落点按 mode 切换** —— `prod` 走 `POST /instance/start`，
 *       `test` 走测试域（不写业务表、不产生生产待办）。</li>
 * </ul>
 */
export interface StartFlowProps {
  /** 内嵌模式：由父组件指定流程定义ID（不从 URL 取） */
  defId?: string;
  /** 渲染/提交的节点（默认开始节点）；测试页切换「查看节点」时用 */
  nodeKey?: string;
  /** prod=正式发起（缺省，保持兼容） / test=测试域 / preview=设计态只读预览 */
  mode?: 'prod' | 'test' | 'preview' | 'instance';
  /** mode=test 时的测试发起人（缺省为当前登录用户） */
  testUserId?: string;
  /** 内嵌：不渲染外层 PageContainer、不做「发起后自动关闭」 */
  embedded?: boolean;
  /** 变化即重新加载渲染包（父组件推进流程后递增） */
  refreshKey?: number;
  /** 提交完成回调（父组件据此刷新测试状态 / 历史） */
  onSubmitted?: (payload: any) => void;
  /** instance 模式：渲染已有实例的办理视图（与新建页统一入口，替代原 FlowFormPanel） */
  instanceId?: string;
  /**
   * instance 模式：当前办理任务ID（bizTaskId 或引擎 Task.getId()）。
   *
   * <p>生产办理页（ApprovalPage）从消息中心只拿到 taskId，透传下来让 InstanceFlow 的 fresh
   * 复检 / 写操作锚定到具体待办（会签同节点多任务时避免取错），与独立办理页同口径。</p>
   */
  taskId?: string | number;
  /** 实例态展示：流程名称（节点徽标） */
  defName?: string;
  /** 实例态展示：流程 BPMN XML（流程图页签）；缺省由本组件按 defId 拉取 */
  bpmnXml?: string;
  /** 实例态展示：测试结果节点清单（带 status/passTimes），用于「流程状态」页签 */
  resultNodes?: any[];
  /** 实例态展示：流程出口清单（result.links / designLinks），用于推导「下个节点」及其操作者 */
  links?: any[];
  /**
   * 实例「当前所在节点」Key（流程此刻流转到的节点）。透传给 InstanceFlow 决定头部与流程图高亮，
   * 与「查看节点」解耦：测试页传 `result.currentNodeKey`，正式办理页传当前任务节点（即 `nodeKey`）。
   */
  currentNodeKey?: string;
  /** 实例「当前所在节点」名称（不传则 InstanceFlow 自行按节点清单/渲染包解析） */
  currentNodeName?: string;
  /** 实例态：点流程图节点切换查看节点 */
  onSelectNode?: (nodeKey?: string) => void;
  /** 实例态：办理成功回调 */
  onOperated?: () => void;
  /** 实例态：是否测试域实例（is_test=1） */
  testMode?: boolean;
  /** 实例态：实例状态（0运行中 1通过 2不通过 3撤销 4暂停） */
  instanceStatus?: number;
  /** 实例态：当前节点是否存在待办 */
  hasPending?: boolean;
  /** 实例态：提交中（按钮 loading） */
  submitting?: boolean;
  /** 实例态：单步提交（带签字意见与表单值推进一个节点） */
  onStep?: (payload: { opinion?: string; formData?: Record<string, any> }) => void;
  /** 实例态：表单值变化回传（测试页「继续测试」带最新值提交用） */
  onValuesChange?: (values: Record<string, any>) => void;
}

const StartFlow: React.FC<StartFlowProps> = (props) => {
  const { initialState } = useModel('@@initialState');
  const userId = initialState?.currentUser?.userid;
  const { buttons } = usePageButtons('workflow_create');

  const qs = new URLSearchParams(window.location.search);
  // defId / dataId 均为 19 位雪花 ID，全程保持字符串（Number() 会丢精度）
  const urlDefId = qs.get('defId');
  /** prod=正式发起 / test=测试域 / preview=设计态只读预览；缺省 prod（现有收藏/菜单链接不失效） */
  const mode: 'prod' | 'test' | 'preview' | 'instance' = props.mode || (qs.get('mode') as any) || 'prod';
  /** 内嵌（被父组件套用）：不渲染外层容器、不做自动关闭 */
  const embedded = !!props.embedded;
  const isTest = mode === 'test';
  const isPreview = mode === 'preview';
  /** 实例态：渲染已有实例的办理视图（替代原 FlowFormPanel），与新建页统一为同一入口 */
  const isInstance = mode === 'instance';
  /**
   * 由「草稿」续填进入时带上的草稿实例ID（表单直发无）。
   *
   * <p>⚠️ 必须是<b>首次挂载时的快照</b>（useState 惰性初始化），<b>不能</b>每次渲染实时读 URL：
   * 保存草稿成功后会把 instanceId 回写到地址栏，若实时读取，该值会在保存引发的重渲染中变化，
   * 从而触发下方「草稿续填」effect 重新去查这条<b>刚刚创建</b>的草稿；一旦该次查询未命中
   * （时序/解析差异），就会把它误判成「该草稿已不存在」—— 表现为<b>保存成功却弹出草稿不存在</b>，
   * 并连带把保存/提交按钮停用。快照后地址栏回写不再影响本页状态。</p>
   */
  const [instanceId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('instanceId'),
  );
  /** 独立路由（从待办/我的请求/已办点进来）时 nodeKey 由 URL 带入；内嵌时由 props 带入 */
  const urlNodeKey = new URLSearchParams(window.location.search).get('nodeKey');
  /** 消息中心“查看流程表单”带入的征询扩展任务ID：被征询人据此在表单上提交意见 */
  const consultId = new URLSearchParams(window.location.search).get('consultId');
  /** 由「单据」发起时带上的业务数据ID（formtable_main_{formId}.id）；
   *  「表单直发」不带 → 后端自造唯一占位 dataId（data_id 列 NOT NULL + uk_biz_key 唯一） */
  const dataId = new URLSearchParams(window.location.search).get('dataId');
  /** 实例态生效的实例ID：内嵌由 props 带入，独立路由由 URL ?instanceId= 带入 */
  const effectiveInstanceId = props.instanceId ?? (instanceId || undefined);
  // defId 为 state：草稿续填时由实例详情回填（URL 可能不带 defId）
  const [defId, setDefId] = useState<string | undefined>(props.defId || urlDefId || undefined);
  // 流程级签字意见策略（插入位置等）
  const runtimeSettings = useProcessRuntimeSettings(defId);
  const opinionBeforeForm = runtimeSettings.opinion?.insertPosition === 'before';
  /** 当前草稿实例ID（保存草稿后回填；提交时作为 draftInstId 原地提升） */
  const [draftInstId, setDraftInstId] = useState<string>('');
  /** 实例「当前所在节点」Key（流程此刻流转到的节点）：从实例详情回填，
   *  用于标题（已流转到下一节点时显示「处理 - 提交xx节点的审批」）与流程图高亮 */
  const [instanceCurrentNodeKey, setInstanceCurrentNodeKey] = useState<string | undefined>();
  /** 由 URL 带入的草稿实例已被删除（待办/其他列表删过）：置 true 后禁止保存/提交，避免「删了又复活」 */
  const [instanceGone, setInstanceGone] = useState<boolean>(false);
  /**
   * 本页已过期（界面状态与实例状态不一致）。
   *
   * <p>与「草稿已删除」并列的另一类不一致：草稿已在别处被<b>提交</b>（实例状态不再是草稿），
   * 而本页仍按草稿在编辑。非空即禁止保存/提交并提示用户改从「待办 / 我的请求」继续处理。</p>
   */
  const [staleReason, setStaleReason] = useState<string>('');
  /**
   * 已「提升为正式实例」的实例ID（即本页的草稿已在别处发起成功）。
   *
   * <p>用于把「草稿不存在」与「草稿已发起」区分开：后者实例仍在、只是状态变了，
   * 横幅据此给出「前往办理」入口，让已发布流程能继续流转，而不是死在「本页已过期」上。</p>
   */
  const [promotedInstId, setPromotedInstId] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');
  const [def, setDef] = useState<WfProcessDefinition | null>(null);
  // 自定义函数（workflow_formula）：随表单作用域加载，供提交载荷里的公式求值
  const customFns = useCustomFunctionResolver(def?.formId);
  const [nodes, setNodes] = useState<WfProcessNode[]>([]);
  const [startNodeKey, setStartNodeKey] = useState<string | undefined>();
  const [bpmnXml, setBpmnXml] = useState<string>('');
  const [pkg, setPkg] = useState<any>(null);
  const [layoutData, setLayoutData] = useState<any>(null);
  const [nodePermission, setNodePermission] = useState<NodePermissionResolver | undefined>();
  const [tab, setTab] = useState<'form' | 'diagram' | 'status' | 'resource'>('form');
  const [opinion, setOpinion] = useState<string>('');
  const [opinionResource, setOpinionResource] = useState<any>({});
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [done, setDone] = useState<boolean>(false);
  /** 发起成功后的 L3 自检提示（业务行 / request_id / 引擎部署） */
  const [selfChecks, setSelfChecks] = useState<string[]>([]);
  const previewRef = useRef<any>(null);
  /** 表单当前值（ExcelPreview 的 onValuesChange 实时回填；保存/提交都用它） */
  const formValuesRef = useRef<Record<string, any>>({});
  /** 「保存」后拿到的业务数据ID：再点提交时带上，复用同一条业务行，不重复建行 */
  const [savedDataId, setSavedDataId] = useState<string>(dataId || '');
  /** 草稿续填时由快照回填的表单值（合并到初始值之上） */
  const [snapshotValues, setSnapshotValues] = useState<Record<string, any> | null>(null);
  /** 被征询人入口：征询状态（含宿主任务ID）与回复弹窗 */
  const [consultCtx, setConsultCtx] = useState<any>(null);
  const [consultReplyOpen, setConsultReplyOpen] = useState(false);
  const [consultOpinion, setConsultOpinion] = useState('');
  const [consultSubmitting, setConsultSubmitting] = useState(false);
  const [saving, setSaving] = useState<boolean>(false);
  /**
   * 实例态进度图四色（纯 ACT_HI）：流程图「节点 + 已走连线」着色的数据源。
   * 本页（独立路由 /workflow/create/start?mode=instance）此前没有取，导致 progress 恒空、
   * 退回/流转后流程图与连线都不变色 —— 与正式办理页 ApprovalPage 口径不一致。
   */
  const [progress, setProgress] = useState<WfProgressView | undefined>(undefined);
  /** 每次办理（提交 / 退回 / 转办…）成功 +1：触发重拉进度图等运行态数据 */
  const [flowRefreshKey, setFlowRefreshKey] = useState<number>(0);

  /** 草稿续填：从实例详情回填 defId / dataId / 草稿实例ID（URL 可能只带 instanceId） */
  useEffect(() => {
    // 用 effectiveInstanceId（含 props 传入）：生产办理页 ApprovalPage 只有 taskId、
    // 由薄壳反查后以 props.instanceId 传入，URL 本身不带 instanceId → 必须走这里回填 defId，
    // 否则 PageContainer 标题停留「发起流程」、节点徽标与 renderNodeInfo 也拿不到正确上下文。
    if (!effectiveInstanceId) return;
    (async () => {
      try {
        const inst: any = pickPayload(await getInstance(effectiveInstanceId));
        if (inst && inst.id) {
          // 兜底：历史/收藏里的旧链接带 mode=instance（办理/进度视图），但草稿从未启动引擎、
          // ACT_HI_PROCINST 无行，该视图的 /form/render?instanceId= 会抛「流程实例不存在」。
          // 草稿只能走续填页 → 去掉 mode、补齐 dataId 后重定向一次（不等渲染包报错）。
          const u = new URL(window.location.href);
          if (!embedded && u.searchParams.get('mode') === 'instance' && Number(inst.status) === 5) {
            u.searchParams.delete('mode');
            if (inst.dataId) u.searchParams.set('dataId', String(inst.dataId));
            window.location.replace(u.toString());
            return;
          }
          // 实例已不再是草稿态（别处提交过 / 已归档 / 已终止）→ 本页按草稿编辑的状态已过期。
          // ⚠️ 这**不是**「草稿不存在」：实例仍在，只是已提升为正式实例。必须区分二者，
          //    否则用户会看到「流程明明发起了，却提示草稿已不存在」这类自相矛盾的报错。
          //    记录 promotedInstId → 横幅上给出「前往办理」入口，让已发布流程能继续流转。
          if (Number(inst.status) !== 5) {
            setPromotedInstId(String(inst.id));
            setStaleReason(
              '该流程已发起（当前状态已不是草稿），本页的保存/提交已失效，请在「待办」或「我的请求」中继续处理',
            );
          }
          if (!defId && inst.defId) setDefId(String(inst.defId));
          if (inst.dataId) setSavedDataId(String(inst.dataId));
          setDraftInstId(String(inst.id));
          // 回填「实例当前节点」：流程已流转到下一节点时，标题/流程图应以它为准（而非开始节点）
          if (inst.currentNodeKey != null) setInstanceCurrentNodeKey(String(inst.currentNodeKey));
        } else {
          // 草稿已被删除（待办/我的请求/其他列表删过它）：标记后禁止保存/提交
          setInstanceGone(true);
        }
      } catch {
        // 详情读取失败（含 404 / 实例已删除）→ 同样视为草稿不存在
        setInstanceGone(true);
      }
    })();
  }, [effectiveInstanceId, embedded]);

  /** 实例态：拉取进度图四色（纯 ACT_HI）——流程图节点与「已走连线」着色的唯一数据源。
   *  连线只有 activityColors 能着色（二色 nodeStatus 只管节点），故本页必须取到 progress
   *  才会出现「流转到下一节点的线条变色」；flowRefreshKey 自增即在办理成功后重拉。 */
  useEffect(() => {
    if (!isInstance || !effectiveInstanceId) {
      setProgress(undefined);
      return;
    }
    let alive = true;
    getInstanceProgress(effectiveInstanceId)
      .then((r: any) => {
        if (alive) setProgress(pickPayload(r) || undefined);
      })
      .catch(() => {
        if (alive) setProgress(undefined);
      });
    return () => {
      alive = false;
    };
  }, [isInstance, effectiveInstanceId, flowRefreshKey]);

  /** 草稿续填：拉取草稿表单快照回填到表单初始值 */
  useEffect(() => {
    if (!draftInstId || !startNodeKey) return;
    (async () => {
      try {
        const s: any = pickPayload(await getSnapshot(draftInstId, startNodeKey));
        if (s) {
          try {
            setSnapshotValues(JSON.parse(s));
          } catch {
            // 非 JSON（如空串）忽略
          }
        }
      } catch {
        // 快照读取失败忽略，表单以渲染默认值呈现
      }
    })();
  }, [draftInstId, startNodeKey]);

  /** 征询入口：按 extTaskId 取宿主任务ID，供“提交征询意见”使用 */
  useEffect(() => {
    if (!consultId) {
      setConsultCtx(null);
      return;
    }
    getConsultStatus(consultId)
      .then((res: any) => setConsultCtx(pickPayload(res) || null))
      .catch(() => setConsultCtx(null));
  }, [consultId]);

  const submitConsult = async () => {
    if (!consultCtx?.taskId) {
      message.warning('无法定位征询对应的流程任务');
      return;
    }
    if (isRichTextEmpty(consultOpinion)) {
      message.warning('请填写征询回复意见');
      return;
    }
    setConsultSubmitting(true);
    try {
      const res: any = await consultReplyTask(String(consultCtx.taskId), { opinion: consultOpinion });
      if (res?.success === false) {
        message.error(res?.msg || '征询回复失败');
        return;
      }
      message.success('已提交征询意见');
      setConsultReplyOpen(false);
      setConsultOpinion('');
    } catch (e: any) {
      message.error(e?.msg || e?.message || '征询回复失败');
    } finally {
      setConsultSubmitting(false);
    }
  };

  useEffect(() => {
    if (!defId) {
      setLoadError('缺少流程参数（defId）');
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const d: WfProcessDefinition = pickPayload(await getDefinition(defId));
        if (!d?.id) {
          setLoadError('流程定义不存在或已被删除');
          return;
        }
        setDef(d);
        // 实例态跳过该门禁（实例已存在，无需校验发布状态）。
        // 正式态（prod）仅已发布（status=1）可发起；
        // 测试态（test）/预览态（preview）放行「测试(status=3)」与草稿，仅拦截「停用(status=2)」。
        if (!isInstance) {
          if (isTest || isPreview) {
            if (d.status === 2) {
              setLoadError('该流程已停用，无法测试/预览');
              return;
            }
          } else if (d.status !== 1) {
            setLoadError('该流程未发布或已停用，无法发起');
            return;
          }
        }

        // 流程图（「流程图」页签）
        getBpmn(d.id as any)
          .then((r: any) => setBpmnXml(pickPayload(r) || ''))
          .catch(() => setBpmnXml(''));

        // 节点清单 → 开始节点（nodeType=0；没有则取 sortOrder 最小者）
        const ns: WfProcessNode[] = pickPayload(await listNodes(d.id as any)) || [];
        setNodes(ns);
        const start =
          ns.find((n) => n.nodeType === 0) ||
          [...ns].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))[0];
        const nodeKey = start?.nodeKey;
        setStartNodeKey(nodeKey);
        // 内嵌时父组件可指定「查看/提交的节点」（如测试页切换查看节点）→ 渲染包按该节点取；
        // 缺省仍是开始节点，独立路由行为完全不变
        // 独立路由 /workflow/create/start?nodeKey=... 的 URL 节点必须参与渲染键，
        // 否则审批节点会按开始节点取布局/字段权限（表现为样式与字段显示不一致）。
        const renderKey = props.nodeKey || urlNodeKey || nodeKey;

        // 渲染节点是否为「创建节点」（nodeType=0）：创建节点由发起人自行填单，
        // 不施加节点字段权限限制（字段默认可编辑，权限只用于收紧后续审批节点）。
        // 否则会把创建节点上被显式设为「只读」的字段权限误当成整表只读，
        // 表现为「表单字段不可编辑、浏览/附件弹窗按钮不出现」（与设计态预览同口径应全可编辑）。
        const renderNode = ns.find((n) => String(n.nodeKey) === String(renderKey));
        const isCreateNode = renderNode ? renderNode.nodeType === 0 : renderKey === nodeKey;

        // 审批态渲染包（预览：布局 + 节点字段权限 + 操作菜单；不创建实例）
        if (d.formId && renderKey) {
          // 实例态必须走 /form/render（带业务数据快照）；/form/preview 不带实例数据，
          // 会让审批页所有已填字段显示为空。
          const p: any = isInstance && effectiveInstanceId
            ? pickPayload(await renderForm(
                effectiveInstanceId,
                props.taskId as any,
                renderKey,
                props.testMode,
              ))
            : pickPayload(await renderFormPreview(d.id as any, d.formId, renderKey));
          if (p) {
            setPkg(p);
            try {
              setLayoutData(p.layoutJson ? JSON.parse(p.layoutJson) : null);
            } catch {
              setLayoutData(null);
            }
            // 节点字段权限解析器：scope 回退 dt{idx}_r{row} → dt{idx} → main
            const scopeChain = (scope?: string): string[] => {
              const s = scope || 'main';
              if (/^dt\d+_r\d+$/.test(s)) return [s, s.replace(/_r\d+$/, ''), 'main'];
              if (/^dt\d+$/.test(s)) return [s, 'main'];
              return ['main'];
            };
            if (isCreateNode) {
              // 创建节点：发起人是填单人，不施加节点只读/隐藏限制（与 ExcelPreviewPage 设计态同口径）；
              // 但节点字段权限里的 required 必须传给渲染层显示红色 *，
              // 否则界面无星号、提交却被服务端 /form/validate 按同一份矩阵拦截。
              const requiredByScopeField = new Set<string>();
              (p.fieldPerms || []).forEach((perm: any) => {
                if (perm.required === true || perm.perm === 3) {
                  requiredByScopeField.add(`${perm.scope || 'main'}|${perm.fieldName}`);
                }
              });
              setNodePermission(() => (fieldName: string, scope?: string) =>
                scopeChain(scope).some((sc) => requiredByScopeField.has(`${sc}|${fieldName}`))
                  ? { required: true }
                  : undefined,
              );
            } else {
              const permByScopeField = new Map<string, number>();
              (p.fieldPerms || []).forEach((perm: any) => {
                permByScopeField.set(`${perm.scope || 'main'}|${perm.fieldName}`, perm.perm);
              });
              setNodePermission(() => (fieldName: string, scope?: string) => {
                for (const sc of scopeChain(scope)) {
                  const perm = permByScopeField.get(`${sc}|${fieldName}`);
                  if (perm != null) {
                    return { readonly: perm === 1, required: perm === 3, hidden: perm === 0 };
                  }
                }
                return undefined;
              });
            }
          }
        }
      } catch (e: any) {
        setLoadError(e?.msg || '流程定义加载失败');
      } finally {
        setLoading(false);
      }
    })();
    // props.nodeKey / refreshKey：父组件切换查看节点或推进流程后需重取渲染包
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defId, props.nodeKey, props.refreshKey, mode, effectiveInstanceId, props.taskId, props.testMode]);

  /** 当前「渲染/查看」节点的类型与名称：页头副标题随查看节点变化
   *  - 创建节点（nodeType 0）：「流程:创建 - 流程名 - 创建（草稿）」
   *  - 审批等节点：「流程:处理 - 流程名 - 提交{节点名}节点的审批」
   *  解析顺序：显式查看节点(props.nodeKey/urlNodeKey) → 实例当前节点(instanceCurrentNodeKey)
   *   → 开始节点兜底。原先固定取开始节点，导致「已流转到下一节点」时标题仍写「创建」。 */
  const viewNodeKey = props.nodeKey ?? urlNodeKey;
  const renderNodeInfo = useMemo(() => {
    const n =
      (viewNodeKey && nodes.find((x) => String(x.nodeKey) === String(viewNodeKey))) ||
      (instanceCurrentNodeKey &&
        nodes.find((x) => String(x.nodeKey) === String(instanceCurrentNodeKey))) ||
      nodes.find((x) => String(x.nodeKey) === String(startNodeKey));
    const nodeType = n?.nodeType ?? 0;
    return { nodeType, name: n?.nodeName || '', isCreate: nodeType === 0 };
  }, [nodes, viewNodeKey, instanceCurrentNodeKey, startNodeKey]);

  const initialValues = useMemo<Record<string, any>>(() => {
    const base = pkg?.dataJson || {};
    // 草稿续填：快照值覆盖渲染默认值（与正式提交同一来源，保证回填一致）
    const merged = snapshotValues ? { ...base, ...snapshotValues } : base;
    // 按实例绑定的表单版本快照裁剪：只回显版本内字段，不带入当前结构新增字段
    return trimValuesToFieldNames(merged, pkg?.fieldNames);
  }, [pkg, snapshotValues]);

  /**
   * 节点操作菜单（allowMenus）口径与「办理页」InstanceFlow **完全一致**：
   *   - 渲染包未回来（pkg 为空）→ 不渲染操作按钮，避免闪出不该有的按钮；
   *   - 未配置操作菜单 → 按默认四项（提交/保存/退回/转发）开放，不再全部放行；
   *   - 配置过 → 只给集合内的动作（空数组 = 全部禁用）。
   *
   * allowMenusUnset 仅用于兼容旧响应；遇到 true 也按默认四项处理，不能回退成全量。
   */
  const menuAllowed = useCallback(
    (code: string): boolean => {
      if (!pkg) return false;
      if (pkg.allowMenusUnset === true || pkg.allowMenus == null) {
        return DEFAULT_OPERATE_MENUS.includes(code);
      }
      return (pkg.allowMenus || []).map(String).includes(code);
    },
    [pkg],
  );

  /** 「⋯ 更多」：本页支持的动作（打印/填写意见/附件）∩ 节点允许的动作 */
  const moreMenus = useMemo(() => MORE_MENUS.filter((c) => menuAllowed(c)), [menuAllowed]);

  /** 提交按钮：节点配置里允许「提交」才显示（未配置 = 不限制） */
  const canSubmit = menuAllowed('submit');

  /**
   * 新建流程页的「保存」按钮：只要该流程绑定了表单就始终显示。
   * 「先保存草稿、暂不提交」是新建流程的固有能力，不应被节点操作菜单的开关隐藏
   * （节点操作菜单的「保存」语义面向办理态，与发起态草稿保存不同）。
   */
  const canSave = !!def?.formId;

  const runMore = (code: string) => {
    if (code === 'print') {
      window.print();
      return;
    }
    if (code === 'opinion') {
      focusRichText('start-flow-opinion');
      return;
    }
    message.info('该操作在发起页暂未接入');
  };

  /**
   * 动作前复检（「界面未刷新」场景的草稿页落点）。
   *
   * <p>覆盖「页面打开之后，草稿在待办/我的请求/其他标签页被删除或被提交」：
   * 此时本页显示的仍是原草稿内容 —— 继续保存会让已删除的草稿「复活」成一条新流程，
   * 继续提交则会把已发起的流程当草稿再走一次提升。</p>
   *
   * @return 空串=仍可保存/提交；非空=过期原因（调用方据此中断并提示）
   */
  const recheckDraft = async (): Promise<string> => {
    if (!instanceId) return '';
    try {
      const inst: any = pickPayload(await getInstance(instanceId));
      if (!inst || !inst.id) {
        return '该草稿已不存在（可能已在待办或其他列表删除），无法保存';
      }
      if (Number(inst.status) !== 5) {
        return '该流程已发起（不再是草稿），本页已过期，请在「待办」或「我的请求」中继续处理';
      }
      return '';
    } catch (e: any) {
      const msg = e?.msg || e?.message || '';
      if (msg.includes('不存在')) {
        return '该草稿已不存在（可能已在待办或其他列表删除），无法保存';
      }
      // 网络抖动等无法判定：不拦，由后端 saveDraft 的存在性/状态校验兜底
      return '';
    }
  };

  /** 保存/提交前的统一门禁：过期则中断，并把本页置为过期态（按钮同时停用） */
  const guardDraft = async (): Promise<boolean> => {
    if (instanceGone) {
      message.error('该草稿已不存在（可能已在待办或其他列表删除），无法保存');
      return false;
    }
    if (staleReason) {
      message.error(staleReason);
      return false;
    }
    const reason = await recheckDraft();
    if (reason) {
      setStaleReason(reason);
      message.error(reason);
      return false;
    }
    return true;
  };

  /**
   * 后端拒绝时的统一提示：识别「草稿已不存在 / 已发起」类拒绝并同步把本页置为过期态，
   * 让按钮与横幅一起进入过期状态，避免用户反复点击（后端已是不可能绕过的权威守卫）。
   */
  const notifyDraftFail = (msg: string | undefined, fallback: string) => {
    const text = msg || fallback;
    if (text.includes('草稿已不存在') || text.includes('已发起')) {
      setStaleReason(text);
    }
    message.error(text);
  };

  /**
   * 清掉地址栏里的草稿标识（instanceId / dataId）。
   *
   * <p>用于「草稿已提升为正式实例」之后：URL 上的 {@code instanceId} 是保存草稿时回写的
   * （方便刷新后续填），一旦提交成功它就指向一条<b>已发起</b>的实例。留在地址栏会让本页
   * 再次以「草稿续填」身份加载并被状态校验拦下，表现为「流程已发布却提示草稿不存在」。
   * 清掉即回到干净的发起态，用户可继续新建下一条流程。</p>
   *
   * <p>内嵌（测试页右侧）不动地址栏：宿主页 URL 由父组件掌控。</p>
   */
  const clearDraftFromUrl = () => {
    if (embedded) return;
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('instanceId') && !url.searchParams.has('dataId')) return;
      url.searchParams.delete('instanceId');
      url.searchParams.delete('dataId');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // 地址栏改写失败不影响发起结果，静默降级
    }
  };

  const doStart = async (values: Record<string, any>) => {
    // 写操作门禁：草稿可能已被删除或在别处提交（界面未刷新），过期则绝不发起
    if (!(await guardDraft())) return;
    setSubmitting(true);
    try {
      // 坐标键（{sheetId}__row__col，供 Excel 布局回显）与字段名键（供出口条件 UEL ${字段名}）
      // 一并下发：与「流程测试页 / 办理页」同一口径，保证开始节点的分支判断能拿到变量。
      const payload = buildSubmitValues(layoutData, values, customFns);
      // 服务端复核（节点字段权限必填矩阵 + 明细表必须新增）：与「测试页 /test/step」同口径，
      // 避免只靠前端校验被绕过（前端布局必填校验已在 handleSubmitClick 里跑过）。
      // 校验不通过时后端抛业务异常（HTTP 400，带 msg），由下方 catch 统一提示。
      await validateForm({
        defId: def?.id,
        formId: def?.formId,
        nodeKey: startNodeKey,
        formData: payload,
      });
      const res: any = await startInstance({
        defId: def?.id,
        formId: def?.formId,
        // 有单据/已保存过则回传业务数据ID（复用同一行），否则由后端生成占位值
        // （两者都满足 data_id NOT NULL / biz_key 唯一）
        dataId: dataId || savedDataId || undefined,
        // 草稿续填提交：把草稿实例原地提升为正式运行实例（复用同一行，避免唯一键冲突）
        draftInstId: draftInstId || undefined,
        // 不要写死 def.name：后端 resolveTitle 会按流程级标题设置（标题字段/自定义模板/
        // 节点标题模板）生成实例标题，仅当都没配时才回退流程名。前端传死流程名会让这些配置全部失效。
        title: undefined,
        starter: userId,
        fieldValues: payload,
        variables: payload,
        // 申请人签字意见（写 wf_approval_log 第一条 SUBMIT 记录）
        opinion,
        opinionResource,
      });
      if (res?.success === false) {
        message.error(res?.msg || '发起失败');
        return;
      }
      // 发起后回读实例，取 L3 运行时自检标志（业务行 / request_id / 引擎部署）
      // 后端返回的是字符串形式的实例ID（19 位雪花 ID），原样使用，切勿 Number()
      const instId = pickPayload(res);
      if (instId) {
        try {
          const inst: any = pickPayload(await getInstance(instId)) || {};
          setSelfChecks(collectSelfCheckWarnings(inst));
        } catch {
          // 回读失败不影响发起结果（自检只是提示），静默降级
          setSelfChecks([]);
        }
      }
      setDone(true);
      // 草稿已「原地提升」为正式运行实例（status 5→0，仍是同一条 wf_instance 行）。
      // ⚠️ 必须清掉 URL 里滞留的草稿 instanceId：保存草稿时它被回写到地址栏（见 handleSaveClick），
      //    若发起后不清，用户刷新 / 重开该链接会再次以「草稿续填」身份去查这个已发起的实例，
      //    status 已不是草稿 → 被判成不一致，出现「该草稿已不存在 / 本页已过期」的误报
      //    （流程明明已发布成功，却提示草稿不存在）。清空后本页回到干净的发起态。
      clearDraftFromUrl();
      setDraftInstId('');
    } catch (e: any) {
      notifyDraftFail(e?.msg, '发起失败');
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * 测试域提交（mode=test）：发起一条**测试态实例**（`is_test=1`）。
   *
   * <p>与 {@link #doStart} 的唯一分岔是「提交落点」：正式发起写业务表 + 建正式实例 + 产生生产待办；
   * 测试发起走 `POST /test/start`，**不写业务表**（占位 dataId）、不产生任何生产待办，
   * 之后即可用「自动测试」逐节点推进或手动逐步提交。</p>
   *
   * <p>渲染与校验完全复用正式发起的同一套（同一个渲染包、同一份布局必填、同一套字段权限），
   * 这正是「测试与正式同源」的意义 —— 预览/测试/正式三态共用同一个组件与同一份节点配置。</p>
   */
  const doStartTest = async (values: Record<string, any>) => {
    setSubmitting(true);
    try {
      // 与正式发起同口径：坐标键（Excel 布局回显） + 字段名键（出口条件 UEL ${字段名}）一并下发
      const payload = buildSubmitValues(layoutData, values, customFns);
      const res: any = await startWorkflowTest({
        defId: def?.id,
        testUserId: props.testUserId || userId,
        formData: payload,
      });
      if (res?.success === false) {
        message.error(res?.msg || '发起测试失败');
        return;
      }
      const data: any = res?.data || null;
      if (data?.instId) {
        message.success('测试实例已发起，可「开始自动测试」或手动提交');
      } else {
        message.warning(data?.summary || '预校验未通过，无法发起测试');
      }
      props.onSubmitted?.(data);
    } catch (e: any) {
      message.error(e?.msg || '发起测试失败');
    } finally {
      setSubmitting(false);
    }
  };

  /** 保存（只存不流转）：写业务行 → 建/更新草稿实例与发起人待办 → 记住草稿实例ID，供后续提交复用 */
  const handleSaveClick = async () => {
    if (!def?.formId && !def?.id) {
      message.warning('该流程未绑定表单，无法保存');
      return;
    }
    // 过期/已删除门禁：动作前复检草稿是否仍存在且仍是草稿态
    // （避免「删了又复活」新建一条，或在已发起的实例上继续按草稿保存）
    // 测试域没有「草稿」概念（不写业务表、不建正式草稿），门禁仅 prod 生效（与 handleSubmitClick 同口径）
    if (!isTest && !(await guardDraft())) return;
    setSaving(true);
    try {
      const values = formValuesRef.current || {};
      // 与提交同口径：坐标键（供布局回显）+ 字段名键（供出口条件）一并下发
      const payload = buildSubmitValues(layoutData, values, customFns);
      const res: any = await saveDraft({
        defId: def?.id,
        formId: def?.formId,
        // 已保存过（草稿实例存在）则更新同一行/实例，否则新建。
        // ⚠️ 优先用 URL 的 instanceId：即便内存里 draftInstId 因加载失败被清空，
        //    也能把原始 instanceId 交给后端做存在性校验，删除后点保存会被后端拒绝。
        dataId: savedDataId || undefined,
        instanceId: instanceId || draftInstId || undefined,
        fieldValues: payload,
        // 测试态：建 is_test=1 测试草稿（后端跳过业务行、用占位 dataId、随 /test/cleanup 清理）
        testFlag: isTest,
      });
      // 统一用 pickPayload 取响应载荷：request() 返回可能是「载荷本身 / {data:载荷} /
      // {data:{data:载荷}}」三种形态之一，直接取 res.data 在「载荷本身」形态下会拿到 undefined，
      // 导致 draftInstId 永远设不上、每次保存都新建实例（多点几次生成多条草稿）。
      const savedInstId = pickPayload(res);
      if (res?.success === false) {
        notifyDraftFail(res?.msg, '保存失败');
        return;
      }
      if (savedInstId) {
        setDraftInstId(String(savedInstId));
        // 取回该草稿实例的 dataId（生产态=业务行ID；测试态=占位ID），供后续提交复用
        let nextDataId = savedDataId;
        try {
          const inst: any = pickPayload(await getInstance(savedInstId));
          if (inst?.dataId) {
            setSavedDataId(String(inst.dataId));
            nextDataId = String(inst.dataId);
          }
        } catch {
          // 取 dataId 失败不阻断（savedDataId 已足够）
        }
        // 把草稿实例ID / 业务数据ID 回写到当前页 URL（按requestid 回写机制）：
        // 刷新或重开本页时，URL 带 instanceId → 顶部 effect 自动按「草稿续填」回填，复用同一条草稿，
        // 不会因内存里的 draftInstId 丢失而又新建一条草稿（避免重复流程）。
        // ⚠️ 内嵌（如测试页右侧）不回写：宿主页 URL 由父页掌控，改写会污染测试页地址。
        if (!embedded) {
          const url = new URL(window.location.href);
          url.searchParams.set('instanceId', String(savedInstId));
          if (nextDataId) url.searchParams.set('dataId', nextDataId);
          window.history.replaceState({}, '', url.toString());
        }
      }
      message.success(isTest ? '已保存测试草稿（不写业务表，可继续编辑）' : '已保存草稿（未提交，可继续编辑后再提交）');
    } catch (e: any) {
      notifyDraftFail(e?.msg, '保存失败');
    } finally {
      setSaving(false);
    }
  };

  /** 提交：先校验（节点意见必填）→ 触发 ExcelPreview 布局级必填校验 → 校验通过回调 onSubmit 里真发起 */
  const handleSubmitClick = async () => {
    if (isPreview) return; // 设计态预览只读，不提交
    // 测试域没有「草稿」概念（不写业务表、不建草稿实例），草稿过期门禁仅 prod 生效
    if (!isTest) {
      // 提交前先过门禁：草稿被删或已在别处提交时，本页已过期，不再进入校验/发起链路
      if (!(await guardDraft())) return;
    }
    if (pkg?.opinionRequired && isRichTextEmpty(opinion)) {
      message.warning('当前节点要求填写签字意见，无法提交');
      return;
    }
    if (layoutData) {
      previewRef.current?.submit?.();
      return;
    }
    // 无布局（未设计表单）时直接发起
    doStart({});
  };

  /** 关闭当前标签页（非新标签打开时回退为返回上一页） */
  const closeTab = () => {
    if (window.opener) {
      window.close();
    } else if (window.history.length > 1) {
      window.history.back();
    }
  };

  /**
   * 提交成功后自动关闭本页（按办理页「已提交，即将关闭」的体感）。
   *
   * <p>两个前提，缺一不关：</p>
   * <ol>
   *   <li><b>本页是脚本打开的新标签</b>（{@code window.opener} 存在）——
   *       从待办 / 我的请求 / 菜单点进来的标签页由 {@code window.open} 打开，可直接 close；
   *       直接输入网址或在当前标签内路由过来的页面，浏览器不允许脚本关闭，
   *       此时保留成功页交给用户手动关闭（强行走 history.back 会跳到 about:blank 之类的意外页）。</li>
   *   <li><b>没有 L3 自检提示</b>——自检存在的意义就是让人看到（业务行 / request_id / 引擎部署
   *       是否就绪），自动关闭会把提示一起藏掉；有提示时页面保持打开。</li>
   * </ol>
   */
  useEffect(() => {
    // 内嵌模式不自动关闭：父页面还要继续用同一个页签观察测试结果
    if (embedded) return;
    if (!done || selfChecks.length > 0 || !window.opener) return;
    message.success('流程已发起，本页即将自动关闭');
    const timer = window.setTimeout(() => closeTab(), 1200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, selfChecks]);

  const submitButton = (
    <PermissionButton hasPermission={buttons.some((b: any) => b.code === 'workflow_create_submit')}>
      <Button type="primary" size="small" loading={submitting} disabled={instanceGone || !!staleReason} onClick={handleSubmitClick}>
        提交
      </Button>
    </PermissionButton>
  );

  /**
   * 保存（不提交）：把表单值存为草稿、记住草稿实例ID，之后提交时复用。
   * 生产态写业务行 + 草稿实例；测试态落 is_test=1 测试草稿（不写业务行）；不做必填校验（允许先存草稿）。
   */
  const saveButton = (
    <Button size="small" loading={saving} disabled={instanceGone || !!staleReason} onClick={handleSaveClick}>
      保存
    </Button>
  );

  /** 页面主体：三页签 + 表单 + 签字意见 —— 独立路由与「内嵌复用」共用同一份 */
  const opinionBlock = (
    <div id="start-flow-opinion" style={{ margin: '14px 0 4px' }}>
      <div style={{ fontSize: 13, marginBottom: 4 }}>签字意见</div>
      <OpinionRichTextEditor
        height={220}
        value={opinion}
        onChange={setOpinion}
        resource={opinionResource}
        onResourceChange={setOpinionResource}
        placeholder={pkg?.opinionRequired ? '请填写签字意见（必填）' : '签字意见（可选）'}
      />
    </div>
  );

  const content = (
    <Card styles={{ body: { padding: 16 } }}>
      {isInstance ? (
        <>
          <InstanceFlow
          instanceId={effectiveInstanceId}
          taskId={props.taskId != null ? String(props.taskId) : undefined}
          nodeKey={props.nodeKey ?? (urlNodeKey || undefined)}
          defName={props.defName}
          bpmnXml={props.bpmnXml ?? bpmnXml}
          nodes={props.resultNodes}
          links={props.links}
          progress={progress}
          currentNodeKey={props.currentNodeKey ?? viewNodeKey ?? instanceCurrentNodeKey}
          currentNodeName={props.currentNodeName}
          onSelectNode={props.onSelectNode}
          onOperated={() => {
            // 办理成功（提交/退回/转办…）后自增：重拉进度图，令流程图与连线颜色即时更新
            setFlowRefreshKey((k) => k + 1);
            props.onOperated?.();
          }}
          testMode={props.testMode}
          instanceStatus={props.instanceStatus}
          hasPending={props.hasPending}
          submitting={props.submitting}
          onStep={props.onStep}
          onValuesChange={props.onValuesChange}
          embedded={embedded}
          consultMode={!!consultCtx?.consulting}
          consultHostTaskId={consultCtx?.taskId != null ? String(consultCtx.taskId) : undefined}
          headerExtra={
            consultCtx?.consulting ? (
              <Button size="small" type="primary" onClick={() => setConsultReplyOpen(true)}>
                提交征询意见
              </Button>
            ) : null
          }
          refreshKey={flowRefreshKey}
          isFree={def?.isFree}
          />
        </>
      ) : loading ? (
            <div style={{ padding: 48, textAlign: 'center' }}>
              <Spin />
            </div>
          ) : loadError ? (
            <Result
              status="warning"
              title="无法发起该流程"
              subTitle={loadError}
              extra={
                <Button type="primary" onClick={closeTab}>
                  关闭
                </Button>
              }
            />
          ) : done ? (
            <Result
              status={selfChecks.length ? 'warning' : 'success'}
              title="流程发起成功"
              subTitle={`「${def?.name || ''}」已发起，可在「我的请求」中查看进度。`}
              extra={
                <Button type="primary" onClick={closeTab}>
                  关闭
                </Button>
              }
            >
              {selfChecks.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ textAlign: 'left', maxWidth: 560, margin: '0 auto' }}
                  message="发起自检发现以下问题（流程已发起，但建议处理）"
                  description={
                    <ul style={{ paddingLeft: 18, marginBottom: 0 }}>
                      {selfChecks.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  }
                />
              )}
            </Result>
          ) : (
            <>
              {/* ⓪ 状态不一致横幅：草稿已删除 / 已被提交（界面未刷新）时置顶告警并停用保存提交 */}
              {(instanceGone || staleReason) && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={instanceGone ? '该草稿已不存在' : '本页已过期：流程状态已变更'}
                  description={
                    instanceGone
                      ? '此草稿可能已在待办、我的请求或其他列表中删除，无法继续保存或提交。如需新建，请关闭本页后重新进入发起页。'
                      : `${staleReason}。为避免把过期数据写回，本页的保存/提交已停用，请关闭本页后在「待办」或「我的请求」中打开最新状态。`
                  }
                  action={
                    <Space size={4}>
                      {/* 已发起：直接去办理页继续流转（实例仍在，只是不再是草稿） */}
                      {promotedInstId ? (
                        <Button
                          type="primary"
                          size="small"
                          onClick={() =>
                            window.open(
                              `/workflow/create/start?defId=${defId}&mode=instance&instanceId=${promotedInstId}`,
                              '_blank',
                            )
                          }
                        >
                          前往办理
                        </Button>
                      ) : null}
                      <Button size="small" onClick={() => window.location.reload()}>
                        刷新页面
                      </Button>
                    </Space>
                  }
                />
              )}
              {/* ① 顶部：左 = 三页签（流程表单 / 流程图 / 流程状态）；右 = 提交 / 返回 / ⋯ */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginBottom: 4,
                }}
              >
                <Space
                  size={4}
                  wrap
                  align="center"
                  style={{
                    background: 'transparent',
                    border: '1px solid transparent',
                    borderRadius: 6,
                    padding: '0 12px',
                  }}
                >
                  <Tabs
                    size="small"
                    activeKey={tab}
                    onChange={(v) => setTab(v as 'form' | 'diagram' | 'status' | 'resource')}
                    style={{ marginBottom: 0 }}
                    items={[
                      { key: 'form', label: '流程表单' },
                      { key: 'diagram', label: '流程图' },
                      { key: 'status', label: '流程状态' },
                      // 相关资源：**实例存在才显示**（按requestid>0 才渲染该页签）
                      ...(effectiveInstanceId ? [{ key: 'resource', label: '相关资源' }] : []),
                    ]}
                  />
                </Space>
                <Space size={6} style={{ marginTop: 4 }}>
                  {/* 提交：节点操作菜单允许（或未配置）时显示；preview 只读不提交 */}
                  {!isPreview && canSubmit && submitButton}
                  {/* 保存：生产态写业务行 + 草稿实例；测试态落 is_test=1 测试草稿（不写业务行）；预览态只读 */}
                  {!isPreview && canSave && saveButton}
                  {/* 内嵌由父页面统一提供「返回/关闭」，这里不重复渲染 */}
                  {!embedded && (
                    <Button size="small" onClick={closeTab}>
                      返回
                    </Button>
                  )}
                  {moreMenus.length > 0 && (
                    <Dropdown
                      menu={{
                        items: moreMenus.map((c) => ({
                          key: c,
                          label: MENUS_OPTIONS.find((o) => String(o.value) === c)?.label || c,
                        })),
                        onClick: ({ key }) => runMore(key),
                      }}
                    >
                      <Button size="small" icon={<EllipsisOutlined />} />
                    </Dropdown>
                  )}
                </Space>
              </div>

              {/* ② 表单 / 流程图 / 流程状态 */}
              <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 8px 12px' }}>
                {tab === 'form' && (
                  <>
                    {opinionBeforeForm ? opinionBlock : null}
                    <div>
                      {layoutData ? (
                        <ExcelPreview
                          ref={previewRef}
                          layoutData={layoutData}
                          open
                          standalone
                          hideHeader
                          // preview=设计态只读；其余可编辑（与正式发起同口径）
                          readOnly={isPreview}
                          nodeId={props.nodeKey || urlNodeKey || startNodeKey}
                          nodePermission={nodePermission}
                          instanceId={effectiveInstanceId}
                          defId={defId}
                          formId={def?.formId}
                          initialValues={initialValues}
                          title="流程表单"
                          onClose={closeTab}
                          onValuesChange={(v: Record<string, any>) => {
                            formValuesRef.current = v || {};
                          }}
                          onSubmit={(
                            _values: Record<string, any>,
                            _errors: Record<string, boolean>,
                            valid: boolean,
                          ) => {
                            if (!valid) return;
                            if (isTest) {
                              doStartTest(_values);
                            } else {
                              doStart(_values);
                            }
                          }}
                        />
                      ) : (
                        <Empty description="该节点暂无表单布局（可在流程设计器中设计表单内容）" />
                      )}
                    </div>

                    {/* 签字意见：位置由流程级「签字意见插入位置」决定，默认表单下方 */}
                    {!opinionBeforeForm ? opinionBlock : null}
                  </>
                )}

                {tab === 'diagram' && (
                  <div style={{ padding: '4px 0' }}>
                    {bpmnXml ? (
                      <FlowDiagram bpmnXml={bpmnXml} currentNodeKey={startNodeKey} height={460} />
                    ) : (
                      <Empty description="暂无流程图（该流程未保存 BPMN）" />
                    )}
                  </div>
                )}

                {tab === 'status' && (
                  <div style={{ padding: '4px 0' }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      流程尚未发起：以下为流程节点清单，发起后可在此查看各节点经过情况与审批记录。
                    </Typography.Text>
                    <Table
                      size="small"
                      style={{ marginTop: 8 }}
                      rowKey={(r: any) => String(r.nodeKey)}
                      pagination={false}
                      dataSource={nodes}
                      columns={[
                        {
                          title: '节点名称',
                          dataIndex: 'nodeName',
                          render: (v: string, r: any) => v || r.nodeKey,
                        },
                        {
                          title: '类型',
                          dataIndex: 'nodeType',
                          width: 110,
                          render: (v: number) => <Tag>{NODE_TYPE[v] ?? v}</Tag>,
                        },
                        { title: '节点Key', dataIndex: 'nodeKey', width: 220 },
                      ]}
                    />
                  </div>
                )}

                {tab === 'resource' && effectiveInstanceId && (
                  <RelatedResources instanceId={String(effectiveInstanceId)} />
                )}
              </div>
            </>
          )}
      <Modal
        title="提交征询意见"
        open={consultReplyOpen}
        onCancel={() => setConsultReplyOpen(false)}
        onOk={submitConsult}
        okText="提交"
        cancelText="取消"
        confirmLoading={consultSubmitting}
        destroyOnHidden
      >
        <div style={{ marginBottom: 8, color: 'var(--th-text-secondary, #666)', fontSize: 12 }}>
          {consultCtx?.title || '流程征询'}
          {consultCtx?.nodeKey ? ` · ${consultCtx.nodeKey}` : ''}
        </div>
        <RichTextEditor
          compact
          height={180}
          placeholder="请填写征询回复意见"
          value={consultOpinion}
          onChange={setConsultOpinion}
        />
      </Modal>
    </Card>
  );

  /**
   * 页头路径：正式页与内嵌（流程测试页）**共用同一份**表达式。
   *
   * <p>以前只在「非内嵌」时作为 PageContainer 标题渲染，内嵌（测试页）拿不到，
   * 父页只能自己再拼一套 —— 两处格式一改就漂移。现在单一来源：
   * 正式页作 PageContainer 标题，内嵌作面板顶部一行。</p>
   */
  const flowTitle = def
    ? renderNodeInfo.isCreate
      ? `流程:创建 - ${def.name} - 创建`
      : `流程:处理 - ${def.name} - 提交${renderNodeInfo.name}节点的审批`
    : '';

  // 内嵌模式：不套 PageContainer / 外层背景，由父页面统一布局（如流程测试页的「节点审批情况」）；
  // 但页头路径仍由本组件渲染（与正式页同一份 flowTitle），不再让父页各自实现。
  if (embedded) {
    return (
      <>
        {flowTitle && (
          <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 600, color: 'var(--th-text, #262626)' }}>
            {flowTitle}
          </div>
        )}
        {content}
      </>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--th-bg-layout, #f0f2f5)' }}>
      <PageContainer header={{ title: flowTitle || '发起流程' }}>{content}</PageContainer>
    </div>
  );
};

export default StartFlow;
