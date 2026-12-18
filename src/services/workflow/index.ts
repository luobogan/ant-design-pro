import { request } from 'umi';
import { stringify } from 'qs';
import type { ApiResponse } from '@/services/formmode/typings';
import { pickPayload } from '@/utils/utils';

/**
 * 审批流程服务（对应后端 blade-workflow，前缀 /api/blade-workflow）。
 *
 * 统一封装文档第 6 章接口：流程定义/节点/权限、实例/任务、审批态渲染包、表单校验。
 * 所有接口经网关路由（/blade-workflow/** + StripPrefix=1）命中资源路径。
 */

const WORKFLOW = '/api/blade-workflow';

// ───────────── 流程定义 ─────────────
export interface WfProcessDefinition {
  id?: number;
  procKey?: string;
  /** 关联表单ID：用字符串承载，避免雪花 ID 超出 JS 安全整数 */
  formId?: number | string;
  name?: string;
  version?: number;
  /** 草稿修订号（D15/R11）：saveBpmn 原子递增；保存时回传做乐观并发校验 */
  draftRevision?: number;
  status?: number; // 0草稿 1已发布 3测试（2停用已废除，仅存量数据）
  isFree?: number;
  /** 自由流程预置通用审批节点数量（NULL=后端按默认 5 处理） */
  freeNodePoolSize?: number;
  /** 路径类型（按path_type 字典 code） */
  type?: string;
  /** 对应表单类型：0自定义表单 1系统表单 */
  formType?: number;
  /** 路径描述 */
  description?: string;
  /** 显示顺序 */
  sortOrder?: number;
  /** 自由流程类型：1简易 2高级（按newFreeWfType） */
  freeWfType?: number;
  /** 版本组锚点：指向当前激活版本的 defId（后端 ToString 序列化为字符串；NULL=单版本流程） */
  activeVersionId?: string;
  /** 归档管理策略JSON：强制归档/可归档节点范围/归档后可强制收回/归档后可流程干预 */
  archiveManage?: string;
  /** 撤回管理策略JSON：允许强制收回/允许监控回退/提醒选择总闸/强制收回落点范围 */
  recallManage?: string;
  /** 流程功能设置JSON：标题/水印/批量提交/自动处理/导入/交流/邮件审批等 */
  functionSettings?: string;
  /** 流程提醒设置JSON：提醒方式/范围/提交确认/错误提醒人等 */
  remindSettings?: string;
  /** 流程附件设置JSON：上传/删除/批量下载策略 */
  annexSettings?: string;
  /** 流程签字意见设置JSON：显示顺序/来源/关联/附件/插入位置 */
  opinionSettings?: string;
  /** 流程自定义页面设置JSON：地址/启用/资源类型 */
  customPageSettings?: string;
  /** 流程高级设置JSON：编号/督办/联动/报表/签批/功能管理等 */
  advancedSettings?: string;
}

/**
 * 归档管理策略（解析 {@code archive_manage} JSON）。
 *
 * 对标 既有规范 {@code workflow_base.isoverrb}（归档可强制收回）/ {@code isoveriv}（归档可干预）。
 */
export interface ArchiveManagePolicy {
  /** 是否允许「强制归档」 */
  forceArchiveEnabled?: boolean;
  /** 可归档节点范围；['*'] = 任意节点，否则为 nodeKey 白名单 */
  archiveApplicableNodeKeys?: string[];
  /** 归档后允许「强制收回」 */
  recallFromArchiveEnabled?: boolean;
  /** 归档后允许「流程干预」（回退 / 流转到指定节点） */
  interveneFromArchiveEnabled?: boolean;
}

/**
 * 撤回管理策略（解析 {@code recall_manage} JSON，流程级）。
 *
 * 节点级退回配置（允许被撤回的节点 / 排除选择 / 节点前附加操作）在 BPMN 节点
 * {@code extJson.settings.reject.*} 与 {@code preOperate}，不在此结构内。
 */
export interface RecallManagePolicy {
  /** 是否允许「强制收回」 */
  recallEnabled?: boolean;
  /** 是否允许「监控回退」 */
  rejectEnabled?: boolean;
  /** 允许前端用户选择是否提醒（总闸；节点级 settings.reject.remind 为节点覆盖） */
  remindSelect?: boolean;
  /** 强制收回落点范围：create 仅创建节点 / history 已办+创建 / all 任意可停节点 / specified 指定清单 */
  recallTargetScope?: 'create' | 'history' | 'all' | 'specified';
  /** 强制收回落点范围 = specified 时的指定清单（nodeKey） */
  recallTargetNodeKeys?: string[];
}

/** 节点范围通配符：可归档节点范围含此值表示任意节点均可归档 */
export const ARCHIVE_NODE_KEY_ANY = '*';

/**
 * 解析归档管理策略 JSON。
 *
 * <p>容错口径与后端 {@code WfArchiveRecallPolicy} 一致：空 / 非法 JSON 一律返回 null
 * （= **未配置**，注意区分于「配置了但开关关闭」），非法 JSON 不抛异常打断页面。</p>
 */
export const parseArchiveManage = (json?: string | null): ArchiveManagePolicy | null => {
  if (!json || !json.trim()) return null;
  try {
    const obj = JSON.parse(json);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    return obj as ArchiveManagePolicy;
  } catch {
    return null;
  }
};

/**
 * 解析撤回管理策略 JSON（容错口径同 {@link parseArchiveManage}）。
 */
export const parseRecallManage = (json?: string | null): RecallManagePolicy | null => {
  if (!json || !json.trim()) return null;
  try {
    const obj = JSON.parse(json);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    return obj as RecallManagePolicy;
  } catch {
    return null;
  }
};

/**
 * 判定某节点是否在「可归档节点范围」内（口径与后端一致）。
 *
 * <p>范围含 {@link ARCHIVE_NODE_KEY_ANY} → 任意节点；范围为空 → 视为不限制
 * （是否允许归档仍由 forceArchiveEnabled 决定）。</p>
 */
export const isNodeArchiveApplicable = (
  policy: ArchiveManagePolicy | null,
  nodeKey?: string,
): boolean => {
  const keys = policy?.archiveApplicableNodeKeys;
  if (!keys || keys.length === 0) return true;
  if (keys.includes(ARCHIVE_NODE_KEY_ANY)) return true;
  return !!nodeKey && keys.includes(nodeKey);
};

/**
 * 归一化后的流程级策略（已按「未配置 = 保持既有行为」口径解析）。
 *
 * <p><b>与后端 {@code WfArchiveRecallPolicy} 完全同口径</b>，监控端显隐与后端强校验必须一致：</p>
 * <ul>
 *   <li><b>既有能力</b>（允许强制归档 / 允许强制收回 / 允许监控回退）：缺省 <b>true</b>，
 *       只有<b>显式 false</b> 才关闭 → 存量流程不受影响；</li>
 *   <li><b>全新能力</b>（归档后允许强制收回 / 归档后允许流程干预）：缺省 <b>false</b>，
 *       必须显式开启才可用。</li>
 * </ul>
 */
export interface ResolvedArchiveRecall {
  /** 是否已显式配置归档策略（仅用于诊断展示） */
  archiveConfigured: boolean;
  /** 是否已显式配置撤回策略（仅用于诊断展示） */
  recallConfigured: boolean;
  /** 允许强制归档 */
  forceArchiveEnabled: boolean;
  /** 归档后允许强制收回 */
  recallFromArchiveEnabled: boolean;
  /** 归档后允许流程干预 */
  interveneFromArchiveEnabled: boolean;
  /** 允许强制收回 */
  recallEnabled: boolean;
  /** 允许监控回退 */
  rejectEnabled: boolean;
  /** 允许前端用户选择是否提醒（总闸） */
  remindSelect: boolean;
  /** 强制收回落点范围 */
  recallTargetScope: 'create' | 'history' | 'all' | 'specified';
  /** 强制收回落点「指定清单」（recallTargetScope=specified 时生效） */
  recallTargetNodeKeys: string[];
  /** 可归档节点范围 */
  archiveApplicableNodeKeys: string[];
}

/**
 * 归一化流程级策略：把两列 JSON 解析成「可直接用于显隐裁决」的判定值。
 *
 * @param def 流程定义（只需 archiveManage / recallManage 两个字段）
 */
export const resolveArchiveRecall = (def?: {
  archiveManage?: string;
  recallManage?: string;
} | null): ResolvedArchiveRecall => {
  const a = parseArchiveManage(def?.archiveManage);
  const r = parseRecallManage(def?.recallManage);
  return {
    archiveConfigured: !!a,
    recallConfigured: !!r,
    // 既有能力：显式 false 才关闭
    forceArchiveEnabled: a?.forceArchiveEnabled !== false,
    recallEnabled: r?.recallEnabled !== false,
    rejectEnabled: r?.rejectEnabled !== false,
    // 全新能力：必须显式开启
    recallFromArchiveEnabled: a?.recallFromArchiveEnabled === true,
    interveneFromArchiveEnabled: a?.interveneFromArchiveEnabled === true,
    remindSelect: r?.remindSelect === true,
    recallTargetScope: r?.recallTargetScope || 'all',
    recallTargetNodeKeys: r?.recallTargetNodeKeys || [],
    archiveApplicableNodeKeys: a?.archiveApplicableNodeKeys || [],
  };
};

// ───────────── 用户侧流程列表项（前端复用 WfTaskVO / InstanceVO 结构） ─────────────
/** 待办 / 已办任务项（按后端 WfTaskVO：标题/节点/发起人/状态等语义信息） */
export interface WfTaskItem {
  /** 任务ID（wf_task.id，19 位雪花，字符串承载） */
  id?: string;
  /** 流程实例ID */
  instId?: string;
  /** 流程标题 */
  title?: string;
  /** 流程定义名称 */
  defName?: string;
  /** 流程定义ID */
  defId?: string;
  /** 表单ID */
  formId?: string;
  /** 业务数据ID */
  dataId?: string;
  /** 所属实例状态 0运行中 1通过 2不通过 3撤销 4暂停 5草稿 */
  instStatus?: number;
  /** 节点Key */
  nodeKey?: string;
  /** 节点名称 */
  nodeName?: string;
  /** 办理人 */
  assignee?: string;
  /** 任务状态 0待办 2已办 4办结 6自动提交 7协办 8抄送 11传阅 */
  status?: number;
  /** 扩展任务类型（可靠区分来源）：8=意见征询回复；undefined=引擎原生任务 */
  taskType?: number;
  /** 发起人 */
  starter?: string;
  /** 流程发起时间 */
  startTime?: string;
  /** 任务接收时间 */
  receiveTime?: string;
  /** 任务处理时间 */
  operateTime?: string;
  /** 截止时间 */
  dueTime?: string;
  /** 紧急程度 0/1/2 */
  urgency?: number;
}

/** 我的请求（我发起的流程实例）项 */
export interface MyRequestItem {
  /** 实例ID */
  id?: string;
  /** 流程标题 */
  title?: string;
  /** 流程定义名称 */
  defName?: string;
  /** 表单ID */
  formId?: string;
  /** 实例状态 0运行中 1通过 2不通过 3撤销 4暂停 5草稿 */
  status?: number;
  /** 当前节点名称 */
  currentNodeName?: string;
  /** 发起时间 */
  startTime?: string;
}

// ───────────── Condition 驱动表单描述（后端 /definition/form-condition） ─────────────
export interface FormFieldOption {
  value: any;
  label: string;
  /** 选项描述（浏览框表格列） */
  description?: string;
  /**
   * 选项归属类型（formSelect 使用）。
   * 对应表单下拉用它区分「自定义表单(0) / 系统表单(1)」，
   * 以便选中某类型时只展示同类型的表单。
   */
  type?: any;
}

/** 条件可见规则：依赖字段值 equals / in 命中时可见 */
export interface FormFieldVisibleWhen {
  key: string;
  equals?: any;
  in?: any[];
}

/** 值拆分映射：如 formSelect 拆成 formType / formId */
export interface FormFieldEmits {
  typeKey: string;
  idKey: string;
}

export interface FormField {
  key: string;
  label?: string;
  /** input / textarea / number / select / switch / formSelect / hidden */
  control: string;
  required?: boolean;
  placeholder?: string;
  defaultValue?: any;
  /** 静态选项（select / formSelect 的表单类型选项） */
  options?: FormFieldOption[];
  /** 动态数据源键：formList 等 */
  dataSource?: string;
  searchable?: boolean;
  allowAdd?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  rows?: number;
  tip?: string;
  visibleWhen?: FormFieldVisibleWhen;
  /** 互斥校验：当 key 字段值 equals / in 命中时，本字段校验不通过 */
  conflict?: FormFieldVisibleWhen;
  /** 互斥校验不通过时的提示文案 */
  conflictMessage?: string;
  /** 只读（按viewAttr<3）：控件禁用 */
  readOnly?: boolean;
  /** 校验规则串，按rules，如 required|stringLength:200 */
  rules?: string;
  /** select 渲染形态：1普通下拉 2多选 3单选（按detailtype） */
  detailtype?: number;
  /** 浏览框参数（control=browser 时使用） */
  browser?: {
    type?: string;
    icon?: string;
    iconBgcolor?: string;
    hasAdd?: boolean;
    multiple?: boolean;
  };
  emits?: FormFieldEmits;
}

export interface FormCondition {
  method?: string;
  title?: string;
  fields: FormField[];
}

export interface WfProcessNode {
  id?: number;
  defId?: number;
  nodeKey?: string;
  nodeName?: string;
  nodeType?: number; // 0创建 1审批 2提交 3归档 5等待 6自动处理
  signOrder?: number; // 0或签 1会签 2依次 3抄送不需提交 4抄送需提交
  mergeType?: number; // 0普通 1分叉起点 2分叉中间 3按分支数合并 4指定分支合并 5比例合并
  passNum?: number;
  allowReject?: number;
  allowForward?: number;
  autoApprove?: number;
  sortOrder?: number;
  /** 节点测试状态 0未测试 1通过 2未通过（模拟运行校验结果，设计期使用） */
  testStatus?: number;
  extJson?: string; // 扩展属性（超时/提醒/签章等）
}

/** 节点回收站快照 */
export interface WfNodeRecycle {
  id?: number;
  defId?: number;
  nodeKey?: string;
  nodeName?: string;
  nodeType?: number;
  sortOrder?: number;
  snapshotJson?: string;
  bpmnRevision?: number;
  operatorName?: string;
  createTime?: string;
}

/** 节点配置变更审计日志 */
export interface WfNodeConfigAudit {
  id?: number;
  defId?: number;
  nodeKey?: string;
  nodeName?: string;
  action?: string; // CREATE/UPDATE/DELETE/RESTORE
  changeSummary?: string;
  beforeJson?: string;
  afterJson?: string;
  bpmnRevision?: number;
  operatorId?: number;
  operatorName?: string;
  createTime?: string;
}

export interface WfNodeOperator {
  id?: number;
  nodeId?: number;
  groupNo?: number;
  opType?: number; // 3人员 1部门 2角色 58岗位 ...（按OperatorDBType）
  objId?: string;
  levelMin?: number;
  levelMax?: number;
  bhxj?: number; // 0本部 1含下级 2含上级 3逐级向上
  signOrder?: number;
  batchNo?: number;
  /** E9 签字顺序值 0-999.99（依次审批时决定派单先后；字符串承载小数） */
  signSortValue?: string;
  conditionJson?: string;
  // ── 操作组名称与可见性（V2026.09.21_009 新增列，兼容旧数据走 conditionJson.name） ──
  groupName?: string;
  canView?: number; // 1可见 0不可见（表单填写人是否能看到该操作组），缺省 1
  // ── 协办 / 征询意见人（V2026.09.21_009 新增列） ──
  isCoadjutant?: number; // 1=协办/征询意见人 0=否
  signType?: number; // 协办签字类型
  isSysCoadjutant?: number; // 是否系统协办
  isSubmitDesc?: number; // 提交时是否填写协办描述
  isPending?: number; // 协办是否生成待办
  isModify?: number; // 协办是否可修改表单
  coadjutants?: string; // 协办/征询意见人（人员id串，逗号分隔）
  /** opType=99（组织矩阵）时的矩阵配置 JSON：{matrixId,valueField,conditions:[{condField,wfField,objId,bhxj}]} */
  matrixJson?: string;
}

// 字段权限：0隐藏 1只读 2可编辑 3必填
export type FieldPerm = 0 | 1 | 2 | 3;

/**
 * 字段权限项。
 *
 * **三维度为权威值**（按workflow_nodeform 的 isview / iseditable / ismandatory 三列）；
 * `perm` 是后端下发的**兼容派生列**（0隐藏/1只读/2可编辑/3必填），
 * 由三维度推导（`!visible→0；required→3；editable→2；否则 1`）。
 *
 * 读取时三列均存在则直接用；仅当它们缺省（老数据/老后端）才回退到 `perm`。
 * 提交时可只传三维度，后端会自行派生 `perm` 双写。
 */
export interface FieldPermItem {
  scope: string; // main | dt{idx} | dt{idx}_r{row}（行级，匹配回退：行级 → dt级 → main级）
  fieldName: string;
  /** 字段是否显示 */
  visible?: boolean;
  /** 字段是否可编辑 */
  editable?: boolean;
  /** 字段是否必填 */
  required?: boolean;
  /** 兼容派生列；提交时可省略 */
  perm?: FieldPerm;
}

// 出口（连线）
export interface WfNodeLink {
  id?: number;
  defId?: number;
  fromNodeKey?: string;
  toNodeKey?: string;
  isReject?: number;
  isMustPass?: number;
  /** 是否默认出口 1=是（以 BPMN gateway.default 为事实源） */
  isDefault?: number;
  conditionExpr?: string;
  conditionCn?: string;
  sortOrder?: number;
  /** 是否经由网关折叠而来的逻辑连线 1=是 */
  viaGateway?: number;
  /** 经由的网关节点 key（网关本身不入节点表，凭此字段让网关节点呈现其下游分支） */
  viaGatewayKey?: string;
  /** 既有规范 MoreMenu：出口名称/生成编号/提示/导出条件，附加操作同名字段 extraOperations */
  linkName?: string;
  numberRule?: string;
  tip?: string;
  exportCondition?: string;
  extraOperations?: string;
}

// 流程定义保存请求（后端 DefinitionSaveDTO）
export interface DefinitionSaveDTO {
  definition?: WfProcessDefinition;
  nodes?: WfProcessNode[];
  links?: WfNodeLink[];
  operators?: WfNodeOperator[];
}

export interface DetailPermItem {
  dtIndex: number;
  canAdd?: number;
  canEdit?: number;
  canDelete?: number;
  hideEmpty?: number;
  defaultRows?: number;
  required?: number;
  /** 打印序号 1=打印行号 0=不打印 */
  printSerial?: number;
  /** 打印允许滚动 1=允许 0=不允许 */
  allowScroll?: number;
  /** 打印开启分页 1=分页 0=不分页 */
  openPaging?: number;
}

/**
 * 明细表字段筛选项（按「明细表数据根据操作者筛选显示」）。
 * 多条规则按「且」关系过滤明细行；modeType 区分显示(1)/打印(2)。
 */
export interface DetailFilterItem {
  dtIndex: number;
  /** 比较字段（明细列 fieldName） */
  fieldName: string;
  /** 比较方式 1等于 2不等于 3包含 4不包含 */
  compareType: number;
  /** 比较值（多值逗号分隔） */
  compareValue?: string;
  /** 过滤后要求至少一条 1=是 0=否 */
  isRequired?: number;
}

/**
 * 后端 create / update 接收的是 DefinitionSaveDTO：
 *   { definition: {...}, nodes: [], links: [], operators: [] }
 * 而列表页表单拿到的是扁平的 { name, procKey, formId }。
 * 若不做包装，后端 dto.getDefinition() 为 null，save() 直接抛
 * 「流程定义不能为空」→ 创建/编辑必然失败。
 * 这里统一包装，调用方传扁平对象或完整 DTO 都可以。
 */
function wrapDefinitionPayload(dto: any): DefinitionSaveDTO {
  if (!dto) return { definition: undefined } as any;
  // 已是完整 DTO（含 definition 字段）则原样返回
  if (Object.prototype.hasOwnProperty.call(dto, 'definition')) return dto as DefinitionSaveDTO;
  return { definition: dto } as DefinitionSaveDTO;
}

export async function createDefinition(dto: any) {
  return request<ApiResponse<number>>(`${WORKFLOW}/definition`, {
    method: 'POST',
    data: wrapDefinitionPayload(dto),
  });
}

/** @deprecated 路线B：定义期语义已下沉 BPMN `wf:` 扩展，经画布 saveBpmn 落库，设计器勿再调用。 */
export async function updateDefinition(id: number, dto: any) {
  return request<ApiResponse<number>>(`${WORKFLOW}/definition/${id}`, {
    method: 'PUT',
    data: wrapDefinitionPayload(dto),
  });
}

/**
 * 从 BPMN XML 导入并自动配置流程（新建版本=1 的草稿定义，解析 wf: 扩展自动创建节点/操作者/操作菜单/字段权限）。
 * 对应后端 POST /definition/import。
 * ⚠️ bpmnXml 按 base64 编码发送，规避 SpringBlade XSS 过滤器把 <bpmn:*> 标签整段删掉（与 saveBpmn 一致）；
 *    后端 importNewDefinition 会对「不含 < 的串」做 base64 解码。
 */
export async function importDefinition(dto: { name?: string; bpmnXml: string }) {
  const encoded = utf8ToBase64(dto.bpmnXml);
  return request<ApiResponse<string>>(`${WORKFLOW}/definition/import`, {
    method: 'POST',
    data: { name: dto.name || '', bpmnXml: encoded },
  });
}

export async function deployDefinition(id: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/deploy`, { method: 'POST' });
}

// BPMN 画布（bpmn-js）保存 / 获取
// 注意：bpmnXml 含大量 <bpmn:*> 标签，会被后端 SpringBlade XSS 过滤器当作非法 HTML 整段删掉，
// 导致只剩文本而无法解析。故发送前做 UTF-8 安全的 base64 编码，后端 WfDefinitionServiceImpl 再解码还原。
/**
 * 保存 BPMN 画布（自动保存与手动保存共用）。
 *
 * @param id 流程定义 ID。⚠️ 雪花 ID（如 2108446420618047490，19 位）**超出JS Number 安全整数
 *        2^53**，调用方必须原样传入后端返回的 string；**禁止 `Number(id)`**——会double 舍入成
 *        2108446420618047488，URL 里就成了不存在的 ID，后端报「流程定义不存在」。
 * @param baseRevision 草稿修订号基线（D15/R11 乐观锁）：传上一次读取/保存时的
 *        `draftRevision`，后端原子条件递增校验，冲突返回「定义已被他人修改」错误；
 *        不传则跳过并发校验（兼容旧调用）。
 */
export async function saveBpmn(id: number | string, bpmnXml: string, baseRevision?: number) {
  const encoded = utf8ToBase64(bpmnXml);
  return request<ApiResponse<number>>(`${WORKFLOW}/definition/${id}/bpmn`, {
    method: 'PUT',
    data: { bpmnXml: encoded, baseRevision: baseRevision ?? null },
  });
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function getBpmn(id: number | string) {
  return request<ApiResponse<string>>(`${WORKFLOW}/definition/${id}/bpmn`, { method: 'GET' });
}

export async function saveAsNewVersion(id: string | number) {
  return request<ApiResponse<string>>(`${WORKFLOW}/definition/${id}/version`, { method: 'POST' });
}

/** 切换当前（激活）版本：版本组内锚点统一指向该版本（不部署、不改发布状态） */
export async function activateVersion(id: string | number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/version/activate`, {
    method: 'POST',
  });
}

/** 版本列表（同 procKey 版本组全部版本，按版本号升序） */
export async function listVersions(id: string | number) {
  return request<ApiResponse<WfProcessDefinition[]>>(`${WORKFLOW}/definition/${id}/versions`, {
    method: 'GET',
  });
}

/** 版本差异行：节点（nodeKey 维度） */
export interface VersionNodeDiff {
  nodeKey?: string;
  sourceName?: string;
  targetName?: string;
  sourceType?: number;
  targetType?: number;
  sourceSignOrder?: number;
  targetSignOrder?: number;
  /** 操作者摘要（opType#objId@groupNo 升序逗号拼接；空串=无操作者） */
  sourceOperators?: string;
  targetOperators?: string;
}

/** 版本差异行：出口（fromNodeKey→toNodeKey 维度） */
export interface VersionLinkDiff {
  fromNodeKey?: string;
  toNodeKey?: string;
  sourceConditionCn?: string;
  targetConditionCn?: string;
  sourceIsReject?: number;
  targetIsReject?: number;
  /** 是否必须经过 */
  sourceIsMustPass?: number;
  targetIsMustPass?: number;
  /** 折叠连线经过的网关 key */
  sourceViaGatewayKey?: string;
  targetViaGatewayKey?: string;
}

/** 版本差异对比结果（source=当前版本，target=被对比版本） */
export interface VersionDiff {
  sourceDefId?: string;
  sourceVersion?: number;
  targetDefId?: string;
  targetVersion?: number;
  addedNodes?: VersionNodeDiff[];
  removedNodes?: VersionNodeDiff[];
  changedNodes?: VersionNodeDiff[];
  addedLinks?: VersionLinkDiff[];
  removedLinks?: VersionLinkDiff[];
  changedLinks?: VersionLinkDiff[];
}

/** 版本差异对比：当前版本 vs 目标版本 */
export async function diffVersion(id: number, targetId: string | number) {
  return request<ApiResponse<VersionDiff>>(`${WORKFLOW}/definition/${id}/version/diff`, {
    method: 'GET',
    params: { targetId },
  });
}

export async function testDefinition(id: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/deploy-test`, { method: 'POST' });
}

export async function withdrawDefinition(id: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/withdraw`, { method: 'POST' });
}

export async function getDefinition(id: number | string) {
  return request<ApiResponse<WfProcessDefinition>>(`${WORKFLOW}/definition/${id}`, { method: 'GET' });
}

/**
 * 获取流程定义表单字段描述（condition 驱动）。
 * 前端据此动态渲染新增/编辑表单，字段增减只需改后端。
 */
export async function getDefinitionFormCondition(method: 'add' | 'edit' = 'add', id?: number) {
  return request<ApiResponse<FormCondition>>(`${WORKFLOW}/definition/form-condition`, {
    method: 'GET',
    params: { method, id },
  });
}

/** 流程级设置分组 key */
export type ProcessSettingGroup = 'function' | 'remind' | 'annex' | 'opinion' | 'customPage' | 'advanced';

/** 读取流程级设置（原始键值，保留未知键） */
export async function getProcessSettings(id: number | string, group: ProcessSettingGroup) {
  return request<ApiResponse<Record<string, any>>>(`${WORKFLOW}/definition/${id}/settings/${group}`, {
    method: 'GET',
  });
}

/** 保存流程级设置（只更新该分组对应列） */
export async function saveProcessSettings(
  id: number | string,
  group: ProcessSettingGroup,
  values: Record<string, any>,
) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/settings/${group}`, {
    method: 'PUT',
    data: values,
  });
}

export async function listDefinitions(formId?: number) {
  return request<ApiResponse<WfProcessDefinition[]>>(`${WORKFLOW}/definition/list`, {
    method: 'GET',
    params: { formId },
  });
}

export async function removeDefinition(id: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}`, {
    method: 'DELETE',
  });
}

export async function listNodes(id: number | string, design = false) {
  return request<ApiResponse<WfProcessNode[]>>(`${WORKFLOW}/definition/${id}/nodes`, {
    method: 'GET',
    // 设计器保存只写草稿；design=true 读草稿，避免面板/角标回退到旧部署配置
    params: design ? { design: true } : undefined,
  });
}

/** 节点回收站列表（表未建时后端返回空列表） */
export async function nodeRecycleList(id: number | string) {
  return request<ApiResponse<WfNodeRecycle[]>>(`${WORKFLOW}/definition/${id}/node-recycle`, {
    method: 'GET',
  });
}

/** 彻底清除回收站快照（不可恢复） */
export async function nodeRecyclePurge(id: number | string, recycleId: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/node-recycle/${recycleId}`, {
    method: 'DELETE',
  });
}

/** 节点配置变更日志（表未建时后端返回空列表） */
export async function nodeAuditLog(id: number | string, nodeKey?: string) {
  return request<ApiResponse<WfNodeConfigAudit[]>>(`${WORKFLOW}/definition/${id}/node-audit`, {
    method: 'GET',
    params: nodeKey ? { nodeKey } : undefined,
  });
}

/** @deprecated 路线B：操作者已下沉 BPMN `wf:node/wf:operator`，勿再调用。 */
export async function configOperator(id: number, nodeKey: string, operators: WfNodeOperator[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/operator`, {
    method: 'PUT',
    // ⚠️ 后端刻意用实体类接收（{ operators: [...] }）而非裸数组：
    //    本环境 @RequestBody 的根类型若为泛型容器（数组/Map）会丢失泛型信息导致反序列化失败
    data: { operators },
  });
}

/** 读取节点操作者 */
export async function getNodeOperators(id: number, nodeKey: string) {
  return request<ApiResponse<WfNodeOperator[]>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/operator`, {
    method: 'GET',
  });
}

/** 同步本节点操作者到其它节点（整体覆盖写入目标节点集合） */
/** @deprecated 路线B：操作者已下沉 BPMN `wf:node/wf:operator`，勿再调用。 */
export async function syncOperatorToNodes(id: number, nodeKey: string, targetNodeKeys: string[]) {
  return request<ApiResponse<boolean>>(
    `${WORKFLOW}/definition/${id}/node/${nodeKey}/operator/sync`,
    { method: 'POST', data: targetNodeKeys },
  );
}

/** 出口（连线）列表 */
export async function listLinks(id: number) {
  return request<ApiResponse<WfNodeLink[]>>(`${WORKFLOW}/definition/${id}/links`, { method: 'GET' });
}

/** 更新节点基础属性（按 nodeKey，保留操作者与字段权限） */
/** @deprecated 路线B：节点属性已下沉 BPMN `wf:node`，勿再调用。 */
export async function updateNode(id: number, nodeKey: string, node: Partial<WfProcessNode>) {
  return request<ApiResponse<WfProcessNode>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}`, {
    method: 'PUT',
    data: node,
  });
}

/** 新增出口（连线） */
/** @deprecated 路线B：出口已下沉 BPMN `wf:link`，新增出口改画布连线，勿再调用。 */
export async function createLink(id: number, link: Partial<WfNodeLink>) {
  return request<ApiResponse<WfNodeLink>>(`${WORKFLOW}/definition/${id}/link`, {
    method: 'POST',
    data: link,
  });
}

// ───────────── 自定义接口动作（注册自定义接口，按） ─────────────

export interface WfCustomAction {
  id?: number;
  /** 接口动作名称 */
  actionName?: string;
  /** 接口动作标识（唯一，节点附加操作按此引用） */
  actionKey?: string;
  /** 接口动作类文件：类全名，须实现 org.springblade.workflow.spi.IWfCustomAction */
  className?: string;
  /** 参数设置（JSON 字符串：[{name,value,isDataSource}]） */
  paramsJson?: string;
  /** 在线编辑的 Java 源码（开发版热加载；为空表示使用工程内已有类） */
  sourceCode?: string;
  /** 源码版本 */
  sourceVersion?: number;
  /** 源码审核状态：APPROVED生效 / PENDING待审核 / REJECTED已驳回 */
  sourceStatus?: string;
  /** 待审核的 Java 源码 */
  pendingSourceCode?: string;
  /** 待审核源码版本 */
  pendingSourceVersion?: number;
  remark?: string;
}

/** 自定义接口动作审计日志 */
export interface WfCustomActionAudit {
  id?: number;
  actionId?: number;
  actionKey?: string;
  actionName?: string;
  className?: string;
  sourceVersion?: number;
  sourceHash?: string;
  changeType?: string;
  operatorId?: number;
  operatorName?: string;
  detail?: string;
  createTime?: string;
}

/** 在线源码能力开关（配置由后端下发） */
export interface CustomActionCapabilities {
  dynamicSourceEnabled?: boolean;
  approvalRequired?: boolean;
}

/** 查询在线源码能力开关 */
export async function getCustomActionCapabilities() {
  return request<ApiResponse<CustomActionCapabilities>>(`${WORKFLOW}/custom-action/capabilities`, {
    method: 'GET',
  });
}

/** 已注册的自定义接口动作列表（节点附加操作「自定义接口动作」下拉来源） */
export async function listCustomActions() {
  return request<ApiResponse<WfCustomAction[]>>(`${WORKFLOW}/custom-action/list`, { method: 'GET' });
}

/** 自定义接口动作详情（消息中心源码审核预览用） */
export async function getCustomActionDetail(id: string | number) {
  return request<ApiResponse<WfCustomAction>>(`${WORKFLOW}/custom-action/${id}`, { method: 'GET' });
}

/** 按类全名读取工程内 Java 源码（编辑时 sourceCode 为空的回显来源） */
export async function getCustomActionSource(className: string) {
  return request<ApiResponse<string>>(`${WORKFLOW}/custom-action/source`, {
    method: 'GET',
    params: { className },
  });
}

/** 注册 / 更新自定义接口动作（标识唯一；类文件须为类全名且实现 IWfCustomAction） */
export async function saveCustomAction(data: WfCustomAction) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/custom-action/save`, {
    method: 'POST',
    data,
  });
}

/** 审核待生效的在线源码（approve=true 通过并热加载，false 驳回） */
export async function auditCustomAction(id: string | number, approve: boolean, remark?: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/custom-action/audit/${id}`, {
    method: 'POST',
    data: { approve, remark },
  });
}

/** 查询动作的审计日志 */
export async function listCustomActionAudit(id: number) {
  return request<ApiResponse<WfCustomActionAudit[]>>(`${WORKFLOW}/custom-action/audit/list/${id}`, {
    method: 'GET',
  });
}

/** 删除自定义接口动作（后端物理删除，避免唯一标识被逻辑删除行占用） */
export async function deleteCustomAction(id: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/custom-action/${id}`, { method: 'DELETE' });
}

/** 更新出口（连线） */
/** @deprecated 路线B：出口属性已下沉 BPMN `wf:link`，勿再调用。 */
export async function updateLink(id: number, linkId: number, link: Partial<WfNodeLink>) {
  return request<ApiResponse<WfNodeLink>>(`${WORKFLOW}/definition/${id}/link/${linkId}`, {
    method: 'PUT',
    data: link,
  });
}

/** 删除出口（连线） */
/** @deprecated 路线B：删除出口改删画布连线，勿再调用。 */
export async function deleteLink(id: number, linkId: number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/link/${linkId}`, {
    method: 'DELETE',
  });
}

/** 移除节点（级联清理操作者/字段权限/明细权限/出口连线/布局） */
/** @deprecated 路线B：删除节点改删画布形状，勿再调用。 */
export async function deleteNode(id: number, nodeKey: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}`, {
    method: 'DELETE',
  });
}

/** 流程模拟运行结果：路径中的一段 */
export interface SimulatePathStep {
  fromNodeKey?: string;
  toNodeKey?: string;
  conditionCn?: string;
}

/** 流程模拟运行结果：单个节点校验结果 */
export interface SimulateNodeResult {
  nodeKey?: string;
  nodeName?: string;
  nodeType?: number;
  status?: number; // 0未测试 1通过 2未通过
  message?: string;
}

/** 流程模拟运行结果（带模拟表单数据走查节点/网关条件） */
export interface SimulateResult {
  allPassed?: boolean;
  path?: SimulatePathStep[];
  nodes?: SimulateNodeResult[];
  summary?: string;
  /** 可读流转时间线（带时间戳的叙述式走查日志，逐事件一行） */
  logLines?: string[];
}

/** 流程模拟运行：带模拟表单数据走查节点/网关条件，回写节点测试状态 */
export async function simulateDefinition(id: number, formData?: Record<string, any>) {
  return request<ApiResponse<SimulateResult>>(`${WORKFLOW}/definition/${id}/simulate`, {
    method: 'POST',
    data: formData || {},
  });
}

/** 保存节点测试状态 0未测试 1通过 2未通过 */
/** @deprecated 路线B：节点测试状态已下沉 BPMN `wf:node@testStatus`，勿再调用。 */
export async function saveNodeTestStatus(id: number, nodeKey: string, status: number) {
  return request<ApiResponse<boolean>>(
    `${WORKFLOW}/definition/${id}/node/${nodeKey}/test-status?status=${status}`,
    { method: 'POST' },
  );
}

export async function getFieldPerm(id: number, nodeKey: string) {
  return request<ApiResponse<FieldPermItem[]>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/field-perm`, {
    method: 'GET',
  });
}

/** @deprecated 路线B：字段权限已下沉 BPMN `wf:node/wf:fieldPerm`，勿再调用。 */
export async function saveFieldPerm(id: number, nodeKey: string, perms: FieldPermItem[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/field-perm`, {
    method: 'PUT',
    data: { nodeKey, perms },
  });
}

export async function getDetailPerm(id: number, nodeKey: string) {
  return request<ApiResponse<DetailPermItem[]>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/detail-perm`, {
    method: 'GET',
  });
}

/** @deprecated 路线B：明细权限已下沉 BPMN `wf:node/wf:detailPerm`，勿再调用。 */
export async function saveDetailPerm(id: number, nodeKey: string, perms: DetailPermItem[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/detail-perm`, {
    method: 'PUT',
    data: { nodeKey, perms },
  });
}

export async function getDetailFilter(id: number, nodeKey: string, modeType?: number) {
  return request<ApiResponse<DetailFilterItem[]>>(
    `${WORKFLOW}/definition/${id}/node/${nodeKey}/detail-filter`,
    { method: 'GET', params: modeType == null ? {} : { modeType } },
  );
}

/** @deprecated 路线B：明细筛选已下沉 BPMN `wf:node/wf:detailFilter`，勿再调用。 */
export async function saveDetailFilter(
  id: number,
  nodeKey: string,
  modeType: number,
  rules: DetailFilterItem[],
) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/definition/${id}/node/${nodeKey}/detail-filter`, {
    method: 'PUT',
    data: { nodeKey, modeType, rules },
  });
}

// ───────────── 实例 / 任务 ─────────────
/**
 * 发起流程。
 * ⚠️ 返回的实例ID是**字符串**：19 位雪花 ID 超出 JS 安全整数，后端已改为 String 返回，
 * 前端务必原样透传，不要 Number()（会丢精度，后续查实例报「流程实例不存在」）。
 */
export async function startInstance(dto: any) {
  return request<ApiResponse<string>>(`${WORKFLOW}/instance/start`, { method: 'POST', data: dto });
}

export async function getInstance(id: string | number) {
  return request<ApiResponse<any>>(`${WORKFLOW}/instance/${id}`, { method: 'GET' });
}

/**
 * 流程实例选择器数据源（表单「相关流程」浏览按钮 30/31/32 用）。
 *
 * 与「我的请求」(/instance/mine) 同源同构，但**不按发起人收口** —— 返回全部可见实例，
 * 供「关联流程」选择任意流程单（可排除当前实例自身，避免自关联）。
 */
export async function instancePicker(params: {
  current?: number;
  pageSize?: number;
  keyword?: string;
  excludeId?: string;
}) {
  return request<ApiResponse<{ records?: any[]; total?: number }>>(`${WORKFLOW}/instance/picker`, {
    method: 'GET',
    params,
  });
}

/** 实例「相关资源」条目（按相关资源页签：按表单资源字段抽取，只读汇总） */
export interface WfInstanceResource {
  /** 1相关流程 2相关文档 3相关附件 */
  resType?: number;
  resId?: string;
  resName?: string;
  creator?: string;
  createTime?: string;
  extraId?: string;
}

/** 实例相关资源：type=0 全部 1相关流程 2相关文档 3相关附件 */
export async function instanceResources(instId: string, type: number = 0) {
  return request<ApiResponse<WfInstanceResource[]>>(`${WORKFLOW}/instance/${instId}/resources`, {
    method: 'GET',
    params: { type },
  });
}

/** 「界面新鲜度」复检结果：判定已打开的页面是否已过期（流程已回退/流转/结束） */
export interface InstanceFreshResult {
  instanceId?: string;
  /** 实例是否存在（false=已被删除） */
  exists?: boolean;
  instanceStatus?: number;
  /** 实例当前节点Key */
  currentNodeKey?: string;
  currentNodeName?: string;
  /** 界面所在节点Key（本次比对的对象） */
  nodeKey?: string;
  nodeName?: string;
  /** 界面所在节点是否仍是活动节点（并行分支安全口径） */
  nodeActive?: boolean;
  /** true=界面已过期，必须拦截保存/提交等写操作 */
  stale?: boolean;
  /** 过期原因（后端已成人话，可直接展示） */
  staleReason?: string;
}

/**
 * 界面新鲜度复检：解决「流程已回退 / 节点被他人流转 / 实例已归档撤回，
 * 而浏览器里的页面仍显示原节点」造成的状态不一致。
 *
 * 调用时机：页面打开后、每次保存/提交等写操作前、以及定时与切回标签页时。
 * stale=true 时必须拦截写操作并按 staleReason 提示用户刷新页面。
 *
 * 注意：实例已被删除时后端抛「流程实例不存在」，故 skipErrorHandler 由调用方兜底处理。
 */
export async function freshInstance(
  id: string | number,
  nodeKey?: string,
  taskId?: string | number,
) {
  return request<ApiResponse<InstanceFreshResult>>(`${WORKFLOW}/instance/${id}/fresh`, {
    method: 'GET',
    params: { nodeKey, taskId },
    skipErrorHandler: true,
  });
}

export async function getInstanceByBiz(formId: number, dataId: number) {
  return request<ApiResponse<any>>(`${WORKFLOW}/instance/by-biz`, { method: 'GET', params: { formId, dataId } });
}

export async function getLogs(id: string | number) {
  return request<ApiResponse<any[]>>(`${WORKFLOW}/instance/${id}/logs`, { method: 'GET' });
}

export interface OpinionQuery {
  tab?: string;
  keyword?: string;
  operator?: string;
  operatorName?: string;
  dept?: string;
  nodeKey?: string;
  startTime?: string;
  endTime?: string;
  current?: number;
  size?: number;
}

export async function getOpinionPage(id: string | number, params: OpinionQuery) {
  return request<ApiResponse<{ total: number; current: number; size: number; records: any[] }>>(
    `${WORKFLOW}/instance/${id}/opinions`,
    { method: 'GET', params },
  );
}

export async function getOpinionReplies(logUuid: string) {
  return request<ApiResponse<any[]>>(`${WORKFLOW}/instance/opinion/${logUuid}/replies`, { method: 'GET' });
}

export async function getOpinionRepliesPage(logUuid: string, params: { parentReplyId?: number; current?: number; size?: number }) {
  return request<ApiResponse<{ total: number; current: number; size: number; records: any[] }>>(
    `${WORKFLOW}/instance/opinion/${logUuid}/replies/page`,
    { method: 'GET', params },
  );
}

export async function addOpinionReply(logUuid: string, data: any) {
  return request<ApiResponse<any>>(`${WORKFLOW}/instance/opinion/${logUuid}/reply`, {
    method: 'POST',
    data,
  });
}

export async function setOpinionReaction(targetType: 'log' | 'reply', targetId: string, kind: 'like' | 'collect' | 'pin', on: boolean) {
  return request<ApiResponse<boolean>>(
    `${WORKFLOW}/instance/opinion/${targetType}/${targetId}/reaction?${stringify({ kind, on })}`,
    { method: 'POST' },
  );
}

/**
 * 节点操作者情况（流程图节点悬浮「操作者」面板 + 节点下方「谁批的」）。
 *
 * 返回 nodeKey → { handled 已操作 / viewed 已查看 / todo 未操作 }，元素为人员ID，
 * 姓名由前端人员字典解析。
 *
 * 注意：与「定义态」的 getNodeOperators(defId, nodeKey)
 * （GET /definition/{id}/node/{nodeKey}/operator）区分——本函数是实例态，
 * 故命名 getInstanceNodeOperators，避免同名导出导致构建失败。
 */
export async function getInstanceNodeOperators(id: string | number) {
  return request<
    ApiResponse<
      Record<
        string,
        {
          handled?: any[];
          viewed?: any[];
          todo?: any[];
          handledNames?: string[];
          viewedNames?: string[];
          todoNames?: string[];
        }
      >
    >
  >(
    `${WORKFLOW}/instance/${id}/node-operators`,
    { method: 'GET' },
  );
}

/** 标记待办已查看（办理人打开办理页时调用，只记首次；流程图「已查看」判定） */
export async function markTaskViewed(taskId: string | number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${taskId}/view`, { method: 'POST' });
}

/** E9 第二套菜单：其他流程参与人提交批注/回复/批示（服务端按节点配置守门） */
export async function submitParticipantOpinion(params: {
  instId: string | number;
  nodeKey: string;
  operatorType: number;
  menu: string;
  opinion: string;
  feedbackChoice?: number;
}) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/participant-opinion`, {
    method: 'POST',
    params,
  });
}

/** 任务详情：由 taskId 解析出 instanceId（消息中心 / 浮窗点击「待办任务」跳转办理页用，含记录级鉴权） */
export async function getTask(id: string | number) {
  return request<ApiResponse<any>>(`${WORKFLOW}/task/${id}`, { method: 'GET' });
}

export async function getSnapshot(id: string | number, nodeKey: string) {
  return request<ApiResponse<string>>(`${WORKFLOW}/instance/${id}/snapshot/${nodeKey}`, { method: 'GET' });
}

export async function listTodo(assignee?: number | string) {
  return request<ApiResponse<WfTaskItem[]>>(`${WORKFLOW}/task/todo`, { method: 'GET', params: { assignee } });
}

export async function listDone(assignee?: number | string) {
  return request<ApiResponse<WfTaskItem[]>>(`${WORKFLOW}/task/done`, { method: 'GET', params: { assignee } });
}

/** 待办/已办服务端分页参数（筛选条件下推 SQL） */
export interface WfTaskPageParams {
  current?: number;
  pageSize?: number;
  title?: string;
  status?: number;
  defId?: string;
  formId?: string;
  beginTime?: string;
  endTime?: string;
}

/** 待办分页：列表页专用；旧 listTodo 仍供办理页/引用选择器使用 */
export async function listTodoPage(params: WfTaskPageParams) {
  return request<ApiResponse<{ records?: WfTaskItem[]; total?: number; current?: number; size?: number }>>(
    `${WORKFLOW}/task/todo/page`,
    { method: 'GET', params },
  );
}

/** 已办分页：列表页专用；旧 listDone 保持全量返回不变 */
export async function listDonePage(params: WfTaskPageParams) {
  return request<ApiResponse<{ records?: WfTaskItem[]; total?: number; current?: number; size?: number }>>(
    `${WORKFLOW}/task/done/page`,
    { method: 'GET', params },
  );
}

/**
 * 分页取数 + 越界兜底。
 *
 * 切回可见补拉时数据可能变少，若用户停在的页码已超过末页，ProTable 会显示空白页。
 * 这里在 total 减小导致越界时，自动用末页页码再取一次，保证始终有数据。
 * 纯请求层处理，不引入 React 状态与额外渲染。
 */
export async function fetchTaskPage(
  fetcher: (p: WfTaskPageParams) => Promise<any>,
  params: WfTaskPageParams,
): Promise<{ data: WfTaskItem[]; total: number; success: boolean }> {
  const read = async (p: WfTaskPageParams) => {
    const res: any = await fetcher(p);
    const page: any = pickPayload(res) || {};
    const list: WfTaskItem[] = Array.isArray(page) ? page : page.records || [];
    const total: number = Array.isArray(page) ? list.length : page.total ?? list.length;
    return { list, total };
  };

  const first = await read(params);
  const current = params.current || 1;
  const size = params.pageSize || 20;
  const lastPage = Math.max(1, Math.ceil(first.total / size));
  if (first.total > 0 && first.list.length === 0 && current > lastPage) {
    const retry = await read({ ...params, current: lastPage });
    return { data: retry.list, total: retry.total, success: true };
  }
  return { data: first.list, total: first.total, success: true };
}

/**
 * 我的请求：我发起的流程实例分页（发起人在服务端收口为当前登录人）。
 *
 * <p>后端返回 MyBatis-Plus 分页对象（records + total），页面按分页消费；
 * 仍保留异常降级：服务未启动 / 无权限时为空态 + Alert，不重复弹全局错误。</p>
 */
export async function listMyRequests(params?: { current?: number; pageSize?: number; title?: string; status?: number }) {
  return request<ApiResponse<{ records?: MyRequestItem[]; total?: number }>>(`${WORKFLOW}/instance/mine`, {
    method: 'GET',
    params,
    skipErrorHandler: true,
  });
}

export async function approveTask(id: string | number, dto?: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/approve`, { method: 'POST', data: dto });
}

/** 批量同意（流程级开启批量提交后可用） */
export async function batchApproveTasks(taskIds: Array<string | number>, dto?: any) {
  return request<ApiResponse<{ total: number; succeeded: number; failed: number; failures: string[] }>>(
    `${WORKFLOW}/task/batch-approve`,
    { method: 'POST', data: { taskIds, approve: dto || {} } },
  );
}

export async function rejectTask(id: string | number, dto?: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/reject`, { method: 'POST', data: dto });
}

export async function rejectNodes(id: string | number) {
  return request<ApiResponse<any>>(`${WORKFLOW}/task/${id}/reject-nodes`, { method: 'GET' });
}

export async function forwardTask(id: string | number, dto: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/forward`, { method: 'POST', data: dto });
}

export async function addSignTask(id: string | number, dto: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/add-sign`, { method: 'POST', data: dto });
}

export async function circulateTask(id: string | number, dto: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/circulate`, { method: 'POST', data: dto });
}

export async function urgeTask(id: string | number, dto?: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/urge`, { method: 'POST', data: dto });
}

/** 办理期超时设置（E9 timeoutSet）：dueTime 为空=清除超时 */
export async function setTaskTimeout(id: string | number, dto: { dueTime?: string; opinion?: string }) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/task/${id}/timeout`, { method: 'POST', data: dto });
}

// ===== 意见征询（E9 consult* 六个码）=====
/** 发出征询（needFeedback=true 对应 consultFb，false 对应 consultNoFb） */
export async function consultTask(id: string | number, dto: { assignees: string[]; opinion?: string; needFeedback?: boolean }) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/consult/${id}`, { method: 'POST', data: dto });
}
/** 征询回复 */
export async function consultReplyTask(id: string | number, dto?: { opinion?: string }) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/consult/${id}/reply`, { method: 'POST', data: dto });
}
/** 征询收回 */
export async function consultRetractTask(id: string | number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/consult/${id}/retract`, { method: 'POST' });
}
/** 征询转办 */
export async function consultTransferTask(id: string | number, dto: { assignee: string; opinion?: string }) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/consult/${id}/transfer`, { method: 'POST', data: dto });
}
/** 查询征询状态 */
export async function getConsultStatus(id: string | number) {
  return request<ApiResponse<any>>(`${WORKFLOW}/consult/${id}`, { method: 'GET' });
}

// ===== 抄送收回（对齐 E9 转发收回：节点配置 circulateRetract/forwardRetract + 弹窗多选批次） =====
/** 可收回的抄送批次（按实例查询，不要求当前有待办） */
export async function listRetractableCirculate(instanceId: string | number) {
  return request<ApiResponse<any>>(`${WORKFLOW}/circulate/retractable`, {
    method: 'GET',
    params: { instanceId: String(instanceId) },
  });
}
/** 收回抄送（批量） */
export async function retractCirculate(dto: {
  instanceId: string | number;
  batchIds: string[];
  opinion?: string;
}) {
  return request<ApiResponse<any>>(`${WORKFLOW}/circulate/retract`, {
    method: 'POST',
    data: { ...dto, instanceId: String(dto.instanceId) },
  });
}

/** 审批人撤回：查询当前用户可撤回的节点（E9 requestWithdraw） */
export async function getWithdrawableNode(id: string | number) {
  return request<ApiResponse<string | null>>(`${WORKFLOW}/instance/${id}/withdrawable-node`, { method: 'GET' });
}
/** 审批人撤回：把自己最后办理过的节点拉回重新办 */
export async function withdrawByHandler(id: string | number, opinion?: string) {
  return request<ApiResponse<string>>(`${WORKFLOW}/instance/${id}/withdraw-by-handler`,
    { method: 'POST', params: { opinion } });
}

/**
 * 实例级动作。
 * ⚠️ id 一律按「字符串」传入：19 位雪花 ID 超出 JS 安全整数（2^53），
 * 经 Number() 会丢精度（如 ...538 → ...500），后端查不到实例（报「流程实例不存在」）。
 */
export async function withdrawInstance(id: string | number, opinion?: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/instance/${id}/withdraw`, { method: 'POST', params: { opinion } });
}

export async function stopInstance(id: string | number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/instance/${id}/stop`, { method: 'POST' });
}

export async function resumeInstance(id: string | number) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/instance/${id}/resume`, { method: 'POST' });
}

export async function cancelInstance(id: string | number, opinion?: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/instance/${id}/cancel`, { method: 'POST', params: { opinion } });
}

// ───────────── 流程实例进度图（四色，纯 ACT_HI） ─────────────
/**
 * 流程实例进度图契约（按「ACT_HI 四色节点落到 BPMN/SIMPLE 双 Viewer」方案）。
 *
 * <p>后端只读 Flowable 历史表（HistoricActivityInstance / HistoricTaskInstance / HistoricProcessInstance），
 * 一次返回 BPMN XML（必须用实例绑定的 processDefinitionId，而非 key 取最新，避免改图后老单高亮错位）
 * 与四个 activityId 集合 + 实例状态。**前端只 addMarker，不自行猜测**。</p>
 *
 * <p>四个集合语义：
 *  - unfinishedActivityIds   进行中（蓝/primary）：ACT_HI 中 endTime == null 的活动；
 *  - finishedActivityIds     已完成活动（绿/success）；
 *  - finishedSequenceFlowIds 已走连线（绿/success）：条件网关实际走的分支；
 *  - rejectedActivityIds     拒绝点（红/danger）：仅实例当前为拒绝态时取最后一条 REJECT 的 taskDefinitionKey；
 *  - cancelledActivityIds    取消态 EndEvent（灰/cancel）：实例为撤销/取消时标记。</p>
 *
 * <p>会签边界：后端先收集 unfinished，再从 finished 中 removeAll(unfinished)（同一 activityId 会同时存在
 * 已结束与未结束记录），确保「当前审」优先于「有人已同意」。驳回去重同理：仅当实例为拒绝态才计算红节点，
 * 并从 finished 移除，避免又绿又红。</p>
 */
export interface WfProgressView {
  /** 实例绑定的 BPMN XML（按 processDefinitionId 取，非 key 取最新） */
  bpmnXml?: string;
  /** 进行中节点 activityId（蓝/primary） */
  unfinishedActivityIds?: string[];
  /** 已完成活动 activityId（绿/success） */
  finishedActivityIds?: string[];
  /** 已走连线 activityId（绿/success） */
  finishedSequenceFlowIds?: string[];
  /** 拒绝点 activityId（红/danger） */
  rejectedActivityIds?: string[];
  /** 取消态 EndEvent activityId（灰/cancel） */
  cancelledActivityIds?: string[];
  /** 实例状态 0运行中 1通过 2不通过 3撤销 4暂停（前端据其纠偏 EndEvent 去绿） */
  instanceStatus?: number;
}

/** 实例进度图取数：后端纯 ACT_HI 计算（blade-workflow 待补，契约已定） */
export async function getInstanceProgress(id: string | number) {
  return request<ApiResponse<WfProgressView>>(`${WORKFLOW}/instance/${id}/progress`, {
    method: 'GET',
    skipErrorHandler: true,
  });
}

/** 进度图节点颜色（与 FlowDiagram 的 wf-act-* marker 一一对应） */
export type WfActColor = 'success' | 'primary' | 'danger' | 'cancel';

/**
 * 把后端四集合合并成「activityId → 颜色」映射，供 FlowDiagram 直接 addMarker。
 *
 * <p>优先级（按文章）：拒绝(danger) > 进行中(primary) > 已完成(success)。
 * 会签/并行下同一 activityId 可能同时落在多个集合，靠这个优先级消解「又绿又红」。</p>
 *
 * <p>注意：EndEvent 的「取消/拒绝态去绿」纠偏在 FlowDiagram 内部按 instanceStatus 完成
 * （前端据元素类型 EndEvent 把其绿色强制改为 cancel），本函数只负责四集合→颜色。</p>
 */
export function buildActivityColors(view?: WfProgressView): Record<string, WfActColor> {
  const map: Record<string, WfActColor> = {};
  // 已完成（活动 + 连线）→ 绿
  (view?.finishedActivityIds || []).forEach((id) => (map[id] = 'success'));
  (view?.finishedSequenceFlowIds || []).forEach((id) => (map[id] = 'success'));
  // 进行中 → 蓝（覆盖绿，保证「当前审」优先）
  (view?.unfinishedActivityIds || []).forEach((id) => (map[id] = 'primary'));
  // 拒绝点 → 红（覆盖绿/蓝，保证红最高优先）
  (view?.rejectedActivityIds || []).forEach((id) => (map[id] = 'danger'));
  // 取消态 → 灰（覆盖绿/蓝；红优先于灰，因为 rejectedActivityIds 已显式给出拒绝点）
  (view?.cancelledActivityIds || []).forEach((id) => {
    if (map[id] !== 'danger') map[id] = 'cancel';
  });
  return map;
}

// ───────────── 审批态渲染包 / 校验 ─────────────
export interface FormRenderPackage {
  instanceId?: number;
  taskId?: number;
  nodeKey?: string;
  nodeName?: string;
  formId?: number;
  dataId?: number;
  instanceStatus?: number;
  /** 表单结构版本号（实例/流程定义绑定的版本；按版本回显布局与字段） */
  formVersion?: number;
  /** 版本快照内的字段清单（仅快照命中时下发；前端据此裁剪初始值，只渲染版本内字段） */
  fieldNames?: string[];
  layoutId?: number;
  layoutJson?: string;
  dataJson?: Record<string, any>;
  fieldPerms?: FieldPermItem[];
  detailPerms?: DetailPermItem[];
  /** 节点明细表「显示时」字段筛选规则（渲染态据此隐藏不匹配的明细行） */
  detailFilters?: DetailFilterItem[];
  readonly?: boolean;
  /** 当前节点「操作菜单」允许的操作码（submit/reject/forward/sign/opinion/attach/print/urge），驱动审批界面按钮栏 */
  allowMenus?: string[];
  /**
   * 操作菜单是否「未配置」（兼容旧响应字段；新后端未配置时直接下发默认四项 allowMenus）。
   *
   * <p>旧响应里 true 表示未配置，前端应按默认四项（提交/保存/退回/转发）处理，不再当作全部可用。
   * 判断时仍优先用本字段而不是 `allowMenus == null`，避免 nullToEmpty 把 null List 变成 []。</p>
   */
  allowMenusUnset?: boolean;
  /**
   * E9 第二套菜单（其他流程参与人）：明细含 key/name/operatorType/feedbackControl/defaultSign。
   * 与 allowMenus 正交；participantMenusUnset=true 表示未配置=不限制。
   */
  participantMenus?: Array<{
    key?: string;
    name?: string;
    operatorType?: number;
    feedbackControl?: number;
    defaultSign?: string;
  }>;
  participantMenusUnset?: boolean;
  /** 当前登录人作为接收人的操作主体（0-6；null/undefined=非接收人） */
  participantOperatorType?: number;
  /** 当前节点是否要求填写审批意见 */
  opinionRequired?: boolean;
  /** 节点「打印内容设置」（来自节点信息 → 表单内容 → 打印模板 → 打印内容设置） */
  printSet?: {
    /** 打印流转意见：0 始终不打印 / 1 放入模板时不打印 / 2 始终打印 */
    flowComment?: number;
    /** 打印意见显示方式：0 只显示最后一次 / 1 显示全部 */
    showType?: number;
    /** 打印意见分栏列数：1 / 2 / 3 */
    remarkColumn?: number;
    /** 打印时不显示空意见 */
    stNull?: boolean;
    /** 打印显示类型：['oldvalue']=沿用显示模板；否则为意见类型键列表 */
    viewTypes?: string[];
  };
  /** 节点「签字意见显示设置」（屏显口径）：显示全部/仅末次、分栏、不显空意见、类型白名单 */
  opinionDisplay?: {
    /** 显示全部意见 1=显示全部 0=仅最后一次 */
    viewTypeAll?: number;
    /** 显示方式 0=倒序 1=正序 */
    showType?: number;
    /** 意见分栏列数 1/2/3 */
    remarkColumn?: number;
    /** 不显示空意见 1=开启 */
    stNull?: number;
    /** 意见类型显示白名单（approve/reject/submit/forward/circulate/sign）；空=全部 */
    viewTypes?: string[];
    /** E9 signfieldids：0头像 1姓名 2节点 3部门 4日期 5时间 6操作；空=全部 */
    signFieldIds?: string[];
    /** vd* 资源列显隐；空=全部 */
    vdColumns?: string[];
  };
  /** 节点「表单页边距」（settings.formContent.margin，custom=true 时下发） */
  formMargin?: {
    custom?: boolean;
    type?: number; // 0自定义 1继承表单默认
    top?: number; bottom?: number; left?: number; right?: number;
  };
  /** 节点「移动模板设置」（settings.formContent.mobile，有 templateName 时下发） */
  mobileTemplate?: {
    templateName?: string;
    nodeKeys?: string[];
  };
}

/** 注意：instanceId 是 19 位雪花 ID，后端以字符串下发；前端务必保持字符串，
 *  转成 number 会丢精度（如 ...92291 → ...92300）导致「流程实例不存在」。 */
export async function renderForm(
  instanceId: string | number,
  taskId?: number,
  nodeKey?: string,
  /**
   * 是否来自测试入口（方案 §6.4 C8 + C12）。
   * 测试面板 / 真人模式必须传 true —— 否则后端对 is_test=1 的实例拒绝渲染；
   * 生产办理页**不传**（否则测试单会回到生产办理链路里）。
   */
  testMode?: boolean,
) {
  return request<ApiResponse<FormRenderPackage>>(`${WORKFLOW}/form/render`, {
    method: 'GET',
    params: { instanceId, taskId, nodeKey, testMode },
  });
}

/**
 * 表单预览（无需实例）：按流程定义/表单/节点返回布局+字段权限+操作菜单，
 * 用于测试页选好流程与发起人后直接打开流程表单查看，不创建测试实例。
 */
export async function renderFormPreview(
  defId: number | string,
  formId: number | string,
  nodeKey?: string,
) {
  return request<ApiResponse<FormRenderPackage>>(`${WORKFLOW}/form/preview`, {
    method: 'GET',
    params: { defId, formId, nodeKey },
  });
}

export async function validateForm(dto: any) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/form/validate`, { method: 'POST', data: dto });
}

/**
 * 保存表单（只存不流转）：按「操作菜单 → 保存」。
 *
 * - 发起态（不带 instanceId）：写/更新业务行，返回业务数据ID（**字符串**，19 位雪花ID）；
 *   之后发起时把该 dataId 回传，流程复用这条业务行，不会新建。
 * - 办理态（带 instanceId + nodeKey）：写业务行 + 同步节点快照，不改任务状态、不推进。
 *
 * 与 validateForm 的区别：保存**不做必填校验**（允许表单不完整，先存后提交）。
 */
export async function saveFormData(dto: any) {
  return request<ApiResponse<string>>(`${WORKFLOW}/form/save`, { method: 'POST', data: dto });
}

/**
 * 保存草稿（只存不流转）：创建/更新草稿实例 + 发起人待办，返回草稿实例ID（字符串）。
 * 再次保存同一草稿时回传 instanceId 复用实例与业务行。
 */
export async function saveDraft(dto: any) {
  return request<ApiResponse<string>>(`${WORKFLOW}/instance/save-draft`, { method: 'POST', data: dto });
}

/**
 * 删除草稿（只删草稿态实例）：删除草稿实例、合成待办、快照与其独占业务数据行。
 * 仅发起人本人或流程管理员可操作；ID 按字符串传，避免 19 位雪花 ID 经 Number() 丢精度。
 */
export async function deleteDraft(id: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/instance/${id}/draft`, { method: 'DELETE' });
}

export async function monitorCount(assignee?: number) {
  return request<ApiResponse<Record<string, number>>>(`${WORKFLOW}/monitor/count`, {
    method: 'GET',
    params: { assignee },
  });
}

// ───────────── 流程监控（管理员视角，全租户） ─────────────
// 端点前缀 /api/blade-workflow/monitor（见 WfMonitorController）。
// 说明：实例 ID 为 19 位雪花，后端以 number 下发时可能超 JS 安全整数，
//       前端统一按字符串传参（与 Request 页一致）；如后端已开启 Long→String 序列化则更稳妥。

/** 监控列表项（复用后端 InstanceVO 语义，补充 overdue / anomalyTags） */
export interface MonitorInstanceItem {
  /** 实例ID（雪花，字符串承载） */
  id?: string;
  /** 流程标题 */
  title?: string;
  /** 流程定义名称 */
  defName?: string;
  /** 流程定义ID */
  defId?: string;
  /** 发起人 */
  starter?: string;
  /** 发起人姓名 */
  starterName?: string;
  /** 当前节点名称 */
  currentNodeName?: string;
  /** 当前节点Key */
  currentNodeKey?: string;
  /** 实例状态 0运行中 1通过 2不通过 3撤销 4暂停 5草稿 */
  status?: number;
  /** 是否超时（运行中且存在已过期未办任务） */
  overdue?: boolean;
  /** 异常标记（业务行缺失 / requestId未回填 / 部署漂移） */
  anomalyTags?: string[];
  /** 是否测试态 1测试 0正式 */
  isTest?: number;
  /** 紧急程度 0/1/2 */
  urgency?: number;
  /** 当前待办任务ID（任务级监管动作 转办/催办 用；无待办时为空） */
  taskId?: string;
  /** 发起时间 */
  startTime?: string;
  /** 结束时间 */
  endTime?: string;
  /** L3 自检：业务行就绪 0/1（NULL=存量未自检） */
  businessRowReady?: number;
  /** L3 自检：requestId 已回填 0/1 */
  requestIdBound?: number;
  /** L3 自检：引擎部署匹配 0/1 */
  engineDeploymentMatched?: number;
}

/** 批量监管动作结果（后端 MonitorBatchResult） */
export interface MonitorBatchResult {
  /** 成功处理的实例ID */
  success?: string[];
  /** 失败的实例ID -> 失败原因 */
  failed?: Record<string, string>;
}

/** 流程监控列表（管理员全租户，筛选条件由 MonitorInstanceQuery 从请求参数绑定） */
export async function monitorList(params: Record<string, any>) {
  return request<ApiResponse<{ records?: MonitorInstanceItem[]; total?: number }>>(
    `${WORKFLOW}/monitor/instances`,
    { method: 'GET', params, skipErrorHandler: true },
  );
}

/** 流程监控「异常」聚合计数（异常 Tab 数据源，含引擎对账差异） */
export interface MonitorAnomalySummary {
  /** 超时实例数（存在已过期未办任务） */
  overdue?: number;
  /** 业务行缺失 */
  businessRowMissing?: number;
  /** requestId 未回填 */
  requestIdUnbound?: number;
  /** 部署漂移 */
  deploymentDrift?: number;
  /** 测试态实例数 */
  testInstances?: number;
  /** 引擎对账差异总数（ledger-shadow，内存计数、重启清零） */
  ledgerTotalDiff?: number;
  /** 台账监听是否已注册 */
  ledgerListenerRegistered?: boolean;
}

export async function monitorAnomalySummary() {
  return request<ApiResponse<MonitorAnomalySummary>>(`${WORKFLOW}/monitor/anomaly-summary`, {
    method: 'GET',
    skipErrorHandler: true,
  });
}

/** 流程监控看板统计（状态分布 / 超时 / 异常 / 按流程定义分布 / 平均耗时） */
export interface MonitorStats {
  /** 总实例数 */
  total?: number;
  /** 各状态计数：0运行中 1通过 2不通过 3撤销 4暂停 5草稿 */
  statusCounts?: number[];
  /** 运行中数 */
  running?: number;
  /** 超时实例数（存在已过期未办任务） */
  overdue?: number;
  /** 异常总数（业务行缺失/requestId未回填/部署漂移） */
  anomalyTotal?: number;
  /** 按流程定义分布 */
  byDef?: Array<{ defId?: number; defName?: string; count?: number; running?: number }>;
  /** 已办结平均耗时（分钟） */
  avgDurationMinutes?: number;
}

export async function monitorStats() {
  return request<ApiResponse<MonitorStats>>(`${WORKFLOW}/monitor/stats`, {
    method: 'GET',
    skipErrorHandler: true,
  });
}

/**
 * 强制收回(收回重填)：方案A 原地回退——把引擎 token 移回目标节点（缺省=创建节点），
 * 实例不终止、ID 与流转历史连续，由发起人重新填写提交。
 * @param targetNodeKey 可选，指定收回到的节点；不传则回到「创建」节点
 */
export async function forceRecallInstance(id: string, opinion?: string, targetNodeKey?: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/instances/${id}/force-recall`, {
    method: 'POST',
    params: { opinion, targetNodeKey },
  });
}

/** 监控-可回退节点：本实例已办理过的节点 + 创建节点（按 既有规范 退回口径，不允许退到未到达节点） */
export async function monitorRejectableNodes(id: string | number) {
  return request<ApiResponse<any>>(
    `${WORKFLOW}/monitor/instances/${id}/rejectable-nodes`,
    { method: 'GET' },
  );
}

/** 监控-回退到指定节点：实例保持运行、不终止；意见必填；resubmitMode 1=逐级(缺省) 2=直达本节点；
 *  runPreOperate 控制回退后是否执行目标节点的「节点前附加操作」（缺省 true） */
export async function monitorRejectTo(
  id: string | number,
  params: { targetNodeKey: string; opinion: string; resubmitMode?: number; runPreOperate?: boolean },
) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/instances/${id}/reject-to`, {
    method: 'POST',
    params,
  });
}

/** 强制归档(强制办结)：terminate(intent=APPROVED)，保留历史 */
export async function forceArchiveInstance(id: string, opinion?: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/instances/${id}/force-archive`, {
    method: 'POST',
    params: { opinion },
  });
}

/** 强制删除实例：逻辑删业务行 + 清引擎运行态 + 清历史 */
export async function deleteInstanceById(id: string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/instances/${id}`, { method: 'DELETE' });
}

/**
 * 批量监管动作（stop/resume/archive/recall/delete）。
 * ids 以逗号串下发，后端 List<Long> 可直接绑定（兼容重复参数与逗号串两种形态）。
 */
export async function batchMonitorAction(action: string, ids: string[]) {
  return request<ApiResponse<MonitorBatchResult>>(`${WORKFLOW}/monitor/instances/batch`, {
    method: 'POST',
    params: { action, ids: ids.join(',') },
  });
}

// ───────────── 浏览框服务（按BrowserBean） ─────────────
// 前端「路径类型」等字段以 BROWSER 控件呈现：点击弹出选择弹窗，经此接口取数。
export const workflowBrowserApi = {
  /** 列表（支持关键字搜索）：type=wftype 等 */
  list: (type: string, keyword?: string) =>
    request<ApiResponse<FormFieldOption[]>>(`${WORKFLOW}/definition/browser/${type}`, {
      method: 'GET',
      params: { keyword },
    }),
  /** 详情（编辑回显已选值标签） */
  get: (type: string, id: number | string) =>
    request<ApiResponse<FormFieldOption>>(`${WORKFLOW}/definition/browser/${type}/${id}`, {
      method: 'GET',
    }),
};

/** 浏览框 wftype「+」新增路径类型，回写新选项（含自增主键），前端直接选中 */
export async function createWorkflowType(dto: {
  typeName: string;
  typeDesc?: string;
  sortOrder?: number;
}) {
  return request<ApiResponse<FormFieldOption>>(`${WORKFLOW}/definition/browser/wftype`, {
    method: 'POST',
    data: dto,
  });
}

// ───────────── 流程测试（设计期校验） ─────────────
// 按「流程测试」：指定发起人走查路径 → 逐节点解析操作者 → 产出测试日志。
// ⚠️ 与 既有规范 差异：既有规范 走真实引擎 + 测试态标记；本项目草稿未部署 Flowable，
//    故走「配置走查测试」（基于节点/出口/操作者配置），不落真实实例。

/** 流程测试：节点操作者 */
export interface WfTestOperator {
  userId?: number;
  userName?: string;
  source?: string;
}

/** 流程测试：单个节点结果 */
export interface WfTestNodeResult {
  nodeKey?: string;
  nodeName?: string;
  nodeType?: number; // 0创建 1审批 2提交 3归档 5等待 6自动处理
  passTimes?: number;
  status?: number; // 0未走到 1走通 2走不通
  message?: string;
  operators?: WfTestOperator[];
}

/** 流程测试：路径中的一段 */
export interface WfTestStep {
  fromNodeKey?: string;
  toNodeKey?: string;
  conditionCn?: string;
}

/** 流程测试：单条出口（连线）的覆盖情况 */
export interface WfTestLinkResult {
  fromNodeKey?: string;
  toNodeKey?: string;
  fromNodeName?: string;
  toNodeName?: string;
  conditionExpr?: string;
  conditionCn?: string;
  passTimes?: number;
  status?: number; // 1走过 0未走过
}

/** 流程测试：单个场景的执行概要 */
export interface WfTestScenario {
  index?: number;
  label?: string;
  formData?: Record<string, any>;
  testStatus?: number;
  reachedEnd?: boolean;
  path?: string[];
  summary?: string;
}

/** 流程测试结果 */
export interface WfTestResult {
  logId?: string;
  testStatus?: number; // 0未通过 1通过 2异常中断 3进行中（交互式测试）
  reachedEnd?: boolean;
  nodeTotal?: number;
  nodePassed?: number;
  costMs?: number;
  summary?: string;
  /** 节点经过次数：nodeKey -> 次数 */
  nodeTimes?: Record<string, number>;
  nodes?: WfTestNodeResult[];
  path?: WfTestStep[];
  /** 测试日志（逐行） */
  log?: string[];
  /** 本次发起的测试态实例ID（wf_instance.id，is_test=1），供渲染真实流程表单界面 */
  instId?: string;
  /** 实例状态 0运行中 1通过 2不通过 3撤销 4暂停（交互式测试） */
  instanceStatus?: number;
  /** 当前停留节点Key（交互式测试） */
  currentNodeKey?: string;
  /** 当前停留节点名称（交互式测试） */
  currentNodeName?: string;
  /** 当前是否存在待办（交互式测试：有待办即可「提交」推进一步） */
  hasPending?: boolean;
  /** 当前节点待办任务ID（交互式测试手动办理/退回用） */
  currentTaskId?: string;
  /** 出口总数 */
  linkTotal?: number;
  /** 被真实走过的出口数 */
  linkPassed?: number;
  /** 逐条出口覆盖情况 */
  links?: WfTestLinkResult[];
  /** 实际执行的场景数（开启分支覆盖时 >1） */
  scenarioCount?: number;
  scenarios?: WfTestScenario[];
}

/** 流程测试历史记录（wf_test_log） */
export interface WfTestLogItem {
  id?: string;
  defId?: string;
  defVersion?: number;
  procKey?: string;
  defName?: string;
  testUserId?: string;
  testUserName?: string;
  testTime?: string;
  costMs?: number;
  testStatus?: number;
  nodeTotal?: number;
  nodePassed?: number;
  reachedEnd?: number;
  summary?: string;
  logContent?: string;
  resultJson?: string;
}

/** 运行一次流程测试 */
export async function runWorkflowTest(dto: {
  defId: any;
  testUserId: any;
  testUserName?: string;
  formData?: Record<string, any>;
  /** 按网关分支反推变量取值、为每个分支额外真跑一次，覆盖到每条出口 */
  coverBranches?: boolean;
}) {
  // skipErrorHandler：错误由测试页自身 try-catch 提示（否则请求层与页面会各弹一条，出现重复提示）
  return request<ApiResponse<WfTestResult>>(`${WORKFLOW}/test/run`, {
    method: 'POST',
    data: dto,
    skipErrorHandler: true,
  });
}

/**
 * 发起一次「交互式测试」：临时部署草稿流程并真实发起测试态实例，但**不自动推进**。
 *
 * 按流程测试页的「开始测试」：发起后停留创建节点等待办理，
 * 前端可「开始自动测试」逐节点推进（可暂停），或手动填写表单后「提交」单步办理。
 */
export async function startWorkflowTest(dto: {
  defId: any;
  testUserId: any;
  testUserName?: string;
  formData?: Record<string, any>;
}) {
  // skipErrorHandler：错误由测试页自身 try-catch 提示（避免请求层与页面各弹一条）
  return request<ApiResponse<WfTestResult>>(`${WORKFLOW}/test/start`, {
    method: 'POST',
    data: dto,
    skipErrorHandler: true,
  });
}

/**
 * 交互式测试-单步推进：提交当前节点的待办，推进到下一节点。
 *
 * 「自动测试」由前端循环调用（每次提交一个节点，可随时暂停）；
 * 「手动测试」由用户填写表单后点「提交」调用一次。
 * formData 非空时会作为流程变量下发引擎，驱动后续排他网关按真实条件选分支。
 */
export async function stepWorkflowTest(dto: {
  instId: any;
  opinion?: string;
  formData?: Record<string, any>;
  /**
   * 本次提交表单值所属的节点 Key（＝右侧表单当前所在节点）。
   * 后端按该节点的布局校验必填，避免「用开始节点表单的值去校验其它节点的必填」造成提交死锁。
   */
  formNodeKey?: string;
}) {
  // skipErrorHandler：错误由测试页自身 try-catch 提示（避免请求层与页面各弹一条，出现「同一提示弹两次」）
  return request<ApiResponse<WfTestResult>>(`${WORKFLOW}/test/step`, {
    method: 'POST',
    data: dto,
    skipErrorHandler: true,
  });
}

/** 交互式测试-查询状态（当前节点 / 待办 / 节点经过次数 / 出口覆盖 / 逐行日志） */
export async function getWorkflowTestState(instId: any) {
  return request<ApiResponse<WfTestResult>>(`${WORKFLOW}/test/state`, {
    method: 'GET',
    params: { instId },
  });
}

/** 交互式测试-待办列表（测试态实例的待办，供手动办理定位 taskId） */
export async function getWorkflowTestTodo(instId: any) {
  return request<ApiResponse<any[]>>(`${WORKFLOW}/test/todo`, {
    method: 'GET',
    params: { instId },
  });
}

/**
 * 「我的测试待办」（真人模式，方案 §6.4 C12）：当前登录人在测试实例上的待办。
 *
 * <p>与 {@link getWorkflowTestTodo} 的区别：那个是「某测试实例的全部待办」（管理面代跑用），
 * 这个按当前登录人过滤 —— 供节点操作者本人从测试入口看到属于自己的测试单。
 */
export async function getMyWorkflowTestTodo() {
  return request<ApiResponse<any[]>>(`${WORKFLOW}/test/my-todo`, {
    method: 'GET',
    // 真人模式是可选路径：失败（如无权限/无待办）不应弹全局错误
    skipErrorHandler: true,
  });
}

/**
 * 真人办理测试待办（方案 §6.4 C12）：与 {@link stepWorkflowTest} 同语义，
 * 额外要求「当前用户是该待办的执行人」（非管理员时），失败由调用方提示。
 */
export async function approveWorkflowTest(dto: {
  instId: any;
  opinion?: string;
  formData?: Record<string, any>;
  formNodeKey?: string;
}) {
  return request<ApiResponse<WfTestResult>>(`${WORKFLOW}/test/approve`, {
    method: 'POST',
    data: dto,
    skipErrorHandler: true,
  });
}

/** 测试历史列表（不传 defId 查全部） */
export async function listWorkflowTest(defId?: any) {
  return request<ApiResponse<WfTestLogItem[]>>(`${WORKFLOW}/test/list`, {
    method: 'GET',
    params: { defId },
  });
}

/** 测试详情（含日志正文与结构化结果） */
export async function getWorkflowTest(id: any) {
  return request<ApiResponse<WfTestLogItem>>(`${WORKFLOW}/test/${id}`, { method: 'GET' });
}

/** 删除测试记录 */
export async function removeWorkflowTest(ids: any[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/test?ids=${ids.join(',')}`, { method: 'DELETE' });
}

/** 清理测试数据：删除所有测试态（is_test=1）的实例/待办/日志/快照，并级联卸载测试部署。
 *  defId 为空时清理全部测试数据。 */
export async function cleanupWorkflowTest(defId?: any) {
  return request<ApiResponse<number>>(`${WORKFLOW}/test/cleanup`, {
    method: 'POST',
    params: { defId },
  });
}

/* ============ 流程监控委托范围（§1.3 部门级委托监控） ============ */

export interface MonitorScopeItem {
  id?: string;
  /** -1 或空 = 全部流程定义（雪花 ID，前端保持字符串，勿 Number() 转换） */
  defId?: number | string;
  /** 范围类型 1分部 2部门 3人员 */
  scopeType?: number;
  /** 人员ID 或 部门/分部ID（-1 表示未设置，雪花 ID 前端保持字符串，勿 Number() 转换） */
  scopeValue?: number | string;
  /** 被委托人ID列表，逗号分隔 */
  monitorUserIds?: string;
  remark?: string;
}

/** 分页查询委托范围配置 */
export async function monitorScopeList(params: Record<string, any>) {
  return request<ApiResponse<{ records?: MonitorScopeItem[]; total?: number }>>(
    `${WORKFLOW}/monitor/scope`,
    { method: 'GET', params },
  );
}

/** 新增委托范围 */
export async function saveMonitorScope(data: MonitorScopeItem) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/scope`, { method: 'POST', data });
}

/** 更新委托范围 */
export async function updateMonitorScope(data: MonitorScopeItem) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/scope`, { method: 'PUT', data });
}

/** 删除委托范围 */
export async function removeMonitorScope(id: number | string) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/monitor/scope/${id}`, { method: 'DELETE' });
}

export interface ShadowSummary {
  testStatus?: number;
  reachedEnd?: boolean;
  nodeTotal?: number;
  nodePassed?: number;
  /** 流转路径的节点Key序列（首段源节点 + 每段目标节点） */
  path?: string[];
  summary?: string;
}

export interface ShadowDiff {
  /** 基准版本（旧）流程定义ID */
  baseDefId?: string | number;
  baseVersion?: number;
  /** 目标版本（新）流程定义ID */
  targetDefId?: string | number;
  targetVersion?: number;
  /** 基准版本走查摘要 */
  base?: ShadowSummary;
  /** 目标版本走查摘要 */
  target?: ShadowSummary;
  /** 逐项差异文案（为空即等价） */
  diffs?: string[];
  /** 两版本是否等价 */
  identical?: boolean;
}

export async function shadowWorkflowTest(dto: {
  defId: any;
  baseDefId?: any;
  testUserId?: any;
}) {
  return request<ApiResponse<ShadowDiff>>(`${WORKFLOW}/test/shadow`, {
    method: 'POST',
    params: { defId: dto.defId, baseDefId: dto.baseDefId, testUserId: dto.testUserId },
    skipErrorHandler: true,
  });
}

// ───────────── 节点超时规则（多条，按节点信息「超时设置」） ─────────────
export interface WfNodeTimeout {
  id?: number;
  defId?: number;
  nodeKey?: string;
  /** 排序（升序执行） */
  seq?: number;
  /** 是否启用 1=是 0=否 */
  enabled?: number;
  /** 起算方式 1=节点到达(收到待办) 2=表单时间字段 */
  startType?: number;
  /** 起算=表单时间字段时的字段名 */
  startField?: string;
  /** 截止=相对时长时的分钟数 */
  durationMin?: number;
  /** 截止方式 1=相对 2=固定时刻(HH:mm) 3=表单时间字段 */
  endType?: number;
  /** 截止=固定时刻时的 HH:mm */
  endFixedTime?: string;
  /** 截止=表单时间字段时的字段名 */
  endField?: string;
  /** 超时动作 autoApprove/forward/assign/remind */
  actionWay?: string;
  /** 动作=forward 时的目标节点（扩展位） */
  targetNodeKey?: string;
  /** 动作=assign 时的指定操作者（人力资源 ID 逗号分隔） */
  operatorIds?: string;
  /** 动作意见 */
  opinion?: string;
  /** 提醒方式 sys=流程提醒 ml=短信 sm=邮件（逗号分隔） */
  remindTypes?: string;
  /** 提醒对象：节点当前处理人 1=是 0=否 */
  remindBeforeOperator?: number;
  /** 提醒对象：指定人员（人力资源 ID 逗号分隔） */
  remindPersons?: string;
}

/** 节点超时规则列表（按 defId + nodeKey） */
export async function listNodeTimeouts(defId: number, nodeKey: string) {
  return request<ApiResponse<WfNodeTimeout[]>>(`${WORKFLOW}/node-timeout/list`, {
    method: 'GET',
    params: { defId, nodeKey },
  });
}

/** 保存节点超时规则（覆盖保存该节点的全部规则，空数组即清空） */
/** @deprecated 路线B：超时规则已下沉 BPMN `wf:node/wf:timeout`，勿再调用。 */
export async function saveNodeTimeouts(defId: number, nodeKey: string, rules: WfNodeTimeout[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/node-timeout/save`, {
    method: 'POST',
    params: { defId, nodeKey },
    data: rules,
  });
}

// ───────────── 节点自定义操作（按钮 + 动作明细 + 权限矩阵） ─────────────
export interface WfCustomOperationAction {
  id?: number;
  opId?: number;
  url?: string;
  httpMethod?: string;
  flowOperation?: string;
  interfaceName?: string;
  paramExpr?: string;
  opinion?: string;
}
export interface WfCustomOperationRight {
  id?: number;
  opId?: number;
  rightType?: string;
  rightValue?: string;
}
export interface WfCustomOperationFull {
  op?: {
    id?: number;
    defId?: number;
    nodeKey?: string;
    btnName?: string;
    btnOrder?: number;
    enabled?: number;
    actionType?: number;
  };
  action?: WfCustomOperationAction;
  rights?: WfCustomOperationRight[];
}

/** 运行时可见按钮（启用） */
// defId 为 19 位雪花 ID：按字符串下发（Number() 会丢精度）；后端 @RequestParam Long 可绑定数字字符串
export async function listCustomOperations(defId: string | number, nodeKey: string) {
  return request<ApiResponse<any[]>>(`${WORKFLOW}/custom-operation/list`, {
    method: 'GET',
    params: { defId, nodeKey },
  });
}
/** 配置用：节点全部按钮（含动作与权限） */
export async function fullCustomOperations(defId: number, nodeKey: string) {
  return request<ApiResponse<WfCustomOperationFull[]>>(`${WORKFLOW}/custom-operation/full`, {
    method: 'GET',
    params: { defId, nodeKey },
  });
}
/** 保存节点自定义操作（覆盖式） */
/** @deprecated 路线B：自定义操作已下沉 BPMN `wf:node/wf:operation`，勿再调用。 */
export async function saveCustomOperations(defId: number, nodeKey: string, payload: WfCustomOperationFull[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/custom-operation/save`, {
    method: 'POST',
    params: { defId, nodeKey },
    data: payload,
  });
}
/** 运行时执行自定义操作 */
// 同 listCustomOperations：opId / instId 均按字符串下发，避免雪花 ID 精度丢失
export async function executeCustomOperation(
  opId: string | number,
  instId: string | number,
  operator?: string | number,
) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/custom-operation/execute`, {
    method: 'POST',
    params: { opId, instId, operator },
  });
}

// ───────────── 按操作类型默认签字意见 ─────────────
export interface WfNodeDefaultSign {
  id?: number;
  defId?: number;
  nodeKey?: string;
  menuType?: string;
  defaultOpinion?: string;
}
/** 取默认签字意见 */
export async function getDefaultSign(defId: number, nodeKey: string, menuType: string) {
  return request<ApiResponse<string>>(`${WORKFLOW}/custom-operation/default-sign`, {
    method: 'GET',
    params: { defId, nodeKey, menuType },
  });
}
/** 保存默认签字意见（覆盖式） */
/** @deprecated 路线B：默认签署已下沉 BPMN `wf:node`（extJson.settings），勿再调用。 */
export async function saveDefaultSigns(defId: number, nodeKey: string, signs: WfNodeDefaultSign[]) {
  return request<ApiResponse<boolean>>(`${WORKFLOW}/custom-operation/default-sign/save`, {
    method: 'POST',
    params: { defId, nodeKey },
    data: signs,
  });
}

// ───────────── 公文正文（odoc） ─────────────
// 对应后端 WfOdocController：正文文档/版本/在线编辑(OnlyOffice)。
export interface OdocVersion {
  id?: string;
  docId?: string;
  versionId?: number;
  fileId?: string;
  fileName?: string;
  /** 文件类型 3doc 7docx 12pdf 13ofd */
  docFileType?: number;
  hasUsedTemplet?: number;
  versionDetail?: string;
  createTime?: string;
}

export interface OdocEditorConfig {
  docServerUrl?: string;
  documentType?: string;
  document?: { fileType?: string; key?: string; title?: string; url?: string; permissions?: any };
  editorConfig?: { callbackUrl?: string; lang?: string; mode?: string; user?: any };
}

/** WPS WebOffice 统一配置（与后端 WpsEditorConfig 同契约，P2 新增） */
export interface WpsEditorConfig {
  editorType?: string;
  mode?: string;
  fileExt?: string;
  fileName?: string;
  readOnly?: boolean;
  appId?: string;
  fileId?: string;
  token?: string;
  timestamp?: number;
  permission?: string;
  userId?: string;
  userName?: string;
  jssdkUrl?: string;
  contentUrl?: string;
  uploadUrl?: string;
  domain?: string;
}

export interface OdocDocInit {
  docId?: string;
  title?: string;
  docStatus?: number;
  currentVersion?: OdocVersion;
  versions?: OdocVersion[];
  /** 编辑器类型：onlyoffice / wps（WPS 统一改造 P2） */
  editorType?: string;
  /** 未部署 OnlyOffice 时为 null */
  editorConfig?: OdocEditorConfig | null;
  /** WPS WebOffice 配置（editor=wps 且已配置 WPS 时非 null；P2 新增） */
  wpsEditorConfig?: WpsEditorConfig | null;
  canEdit?: boolean;
}

export const odocApi = {
  /** 获取或创建正文（按流程实例）。editor: auto(默认) / onlyoffice / wps */
  init: (instanceId: any, defId?: any, title?: string, edit = true, editor = 'auto') =>
    request<ApiResponse<OdocDocInit>>(`${WORKFLOW}/odoc/doc/init`, {
      method: 'POST',
      params: { instanceId, defId, title, edit, editor },
    }),
  /** 正文主记录（「相关文档」字段回显用：id → 标题） */
  getDoc: (docId: any) =>
    request<ApiResponse<{ id?: string; title?: string }>>(`${WORKFLOW}/odoc/doc/${docId}`, { method: 'GET' }),
  /** 公文文档选择器数据源（表单「相关文档」浏览按钮 24/26 用；可按标题检索、可排除指定实例的文档） */
  picker: (params: { current?: number; pageSize?: number; keyword?: string; excludeInstanceId?: string }) =>
    request<ApiResponse<{ records?: any[]; total?: number }>>(`${WORKFLOW}/odoc/doc/picker`, {
      method: 'GET',
      params,
    }),
  /** 版本历史 */
  versions: (docId: any) =>
    request<ApiResponse<OdocVersion[]>>(`${WORKFLOW}/odoc/doc/${docId}/versions`, { method: 'GET' }),
  /** 手动落库新版本（前端先传文件服务拿 fileId） */
  saveVersion: (docId: any, fileId: any, fileName: string, docFileType: number, versionDetail?: string) =>
    request<ApiResponse<OdocVersion>>(`${WORKFLOW}/odoc/doc/version/save`, {
      method: 'POST',
      params: { docId, fileId, fileName, docFileType, versionDetail },
    }),
  /** 回滚到指定版本 */
  rollback: (docId: any, toVersionId: any) =>
    request<ApiResponse<OdocVersion>>(`${WORKFLOW}/odoc/doc/version/rollback`, {
      method: 'POST',
      params: { docId, toVersionId },
    }),
};

/** 版本内容原始下载地址（字节流，浏览器直连）。须先经签名端点换取带 token 的 URL，闭合 DOC-P0-4 */
export const odocContentUrl = async (versionId: any): Promise<string> => {
  const r = await request<any>(`${WORKFLOW}/odoc/sign-url?type=version&id=${versionId}`);
  return typeof r === 'string' ? r : r?.data;
};

// 公文前端全局可配置项（后端经 Nacos 可覆盖，缺省 mj）
export const odocConfigApi = {
  getConfig: () =>
    request<ApiResponse<Record<string, string>>>(`${WORKFLOW}/odoc/config`, { method: 'GET' }),
};

// ───────────── 公文待办 / 已办 / 我的请求（odoc todo） ─────────────
// 对应后端 WfOdocTodoController。办理/退回等动作复用通用 /task/**。
export interface PageResult<T> {
  records: T[];
  total: number;
  current: number;
  size: number;
}

export interface OdocTodoVO {
  taskId?: string;
  instanceId?: string;
  defId?: string;
  officalType?: number;
  title?: string;
  issuedNum?: string;
  receiveNum?: string;
  issuedUnit?: string;
  receiveUnit?: string;
  secretLevel?: string;
  urgency?: string;
  topicType?: string;
  writtenDate?: string;
  issuedDate?: string;
  docId?: string;
  currentNodeKey?: string;
  starter?: string;
  taskStatus?: number;
  receiveTime?: string;
  operateTime?: string;
}

export interface OdocListQuery {
  officalType?: number;
  title?: string;
  secretLevels?: string[];
  beginTime?: string;
  endTime?: string;
  current?: number;
  size?: number;
}

export const odocTodoApi = {
  todo: (query: OdocListQuery) =>
    request<ApiResponse<PageResult<OdocTodoVO>>>(`${WORKFLOW}/odoc/todo`, { method: 'GET', params: query }),
  done: (query: OdocListQuery) =>
    request<ApiResponse<PageResult<OdocTodoVO>>>(`${WORKFLOW}/odoc/done`, { method: 'GET', params: query }),
  myRequest: (query: OdocListQuery) =>
    request<ApiResponse<PageResult<OdocTodoVO>>>(`${WORKFLOW}/odoc/my-request`, { method: 'GET', params: query }),
};

// ───────────── 公文督办（odoc supervise） ─────────────
// 对应后端 WfOdocSuperviseController。
export interface OdocSuperviseVO {
  id?: string;
  instanceId?: string;
  defId?: string;
  officalType?: number;
  title?: string;
  issuedNum?: string;
  supervisorId?: string;
  starterId?: string;
  /** 0督办中 1已办结 2已取消 */
  status?: number;
  deadline?: string;
  remark?: string;
  lastRemindTime?: string;
  createTime?: string;
}

export interface OdocSuperviseQuery {
  officalType?: number;
  /** 0我发起的督办 1我被督办 */
  superviseType?: number;
  status?: number;
  current?: number;
  size?: number;
}

export const odocSuperviseApi = {
  getSetting: (defId: any) =>
    request<ApiResponse<any>>(`${WORKFLOW}/odoc/supervise/setting`, { method: 'GET', params: { defId } }),
  saveSetting: (data: any) =>
    request<ApiResponse<any>>(`${WORKFLOW}/odoc/supervise/setting`, { method: 'POST', data }),
  list: (query: OdocSuperviseQuery) =>
    request<ApiResponse<PageResult<OdocSuperviseVO>>>(`${WORKFLOW}/odoc/supervise/list`, {
      method: 'GET',
      params: query,
    }),
  count: (query: OdocSuperviseQuery) =>
    request<ApiResponse<number>>(`${WORKFLOW}/odoc/supervise/count`, { method: 'GET', params: query }),
  add: (data: { instanceId: any; supervisorId?: any; deadline?: string; remark?: string }) =>
    request<ApiResponse<any>>(`${WORKFLOW}/odoc/supervise`, { method: 'POST', data }),
  remind: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/supervise/${id}/remind`, { method: 'POST' }),
};

// ───────────── 流程督办（supervise） ─────────────
// 与公文督办（odocSuperviseApi）不同：这里是流程级的「督办者设置」+ 运行时自动算人，
// 对应 E9 路径设置 → 高级设置 → 督办设置 与 督办中心。
export interface SuperviseConfigItem {
  id?: any;
  defId?: any;
  opType: number;
  opTypeName?: string;
  objId?: string;
  objName?: string;
  bhxj?: number;
  bhxjName?: string;
  levelMin?: number;
  levelMax?: number;
  conditionJson?: string;
  conditionCn?: string;
  matrixJson?: string;
  isForceRecall?: number;
  enabled?: number;
  sortNo?: number;
  remark?: string;
}

export interface SuperviseItem {
  id: any;
  instanceId: any;
  defId?: any;
  title?: string;
  /** 所属路径（流程名称） */
  defName?: string;
  currentNode?: string;
  currentNodeName?: string;
  supervisorId?: any;
  supervisorName?: string;
  /** 未操作者（当前节点尚未办理的人，对应 E9 第6列） */
  unoperatorNames?: string;
  /** 我是否关注了本实例（对应 E9 workflow_attention，用于第4页签与星标） */
  attended?: boolean;
  starterId?: any;
  starterName?: string;
  /** 是否已督办（对应 E9 LOGTYPE='s'） */
  supervised?: boolean;
  logType?: string;
  remark?: string;
  lastRemindTime?: string;
  createTime?: string;
}

export const superviseApi = {
  /** 取督办者设置列表 */
  listConfig: (defId: any) =>
    request<ApiResponse<SuperviseConfigItem[]>>(`${WORKFLOW}/supervise/config`, {
      method: 'GET',
      params: { defId },
    }),
  /** 保存督办者设置（整表覆盖） */
  saveConfig: (defId: any, configs: any[]) =>
    request<ApiResponse<SuperviseConfigItem[]>>(`${WORKFLOW}/supervise/config`, {
      method: 'POST',
      params: { defId },
      data: configs,
    }),
  /** 删除单条督办者设置 */
  deleteConfig: (defId: any, id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/supervise/config/${id}`, {
      method: 'DELETE',
      params: { defId },
    }),
  /** 督办列表：superviseType 0全部 1未督办 2已督办 3我被督办 */
  list: (query: { superviseType?: number; title?: string; current?: number; size?: number }) =>
    request<ApiResponse<PageResult<SuperviseItem>>>(`${WORKFLOW}/supervise/list`, {
      method: 'GET',
      params: query,
    }),
  /** 我作为督办人的未督办数量（角标） */
  count: () => request<ApiResponse<number>>(`${WORKFLOW}/supervise/count`, { method: 'GET' }),
  /** 关注/取消关注某条督办实例（E9 workflow_attention 语义） */
  toggleAttention: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/supervise/${id}/attention`, { method: 'POST' }),
  /** 我关注的实例ID列表 */
  attentionIds: () =>
    request<ApiResponse<any[]>>(`${WORKFLOW}/supervise/attention/ids`, { method: 'GET' }),
  /** 督办：以督办人身份代替当前处理人推进流程 */
  doSupervise: (id: any, opinion?: string) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/supervise/${id}/do`, {
      method: 'POST',
      params: { opinion },
    }),
  /** 催办提醒：推送消息中心给被督办人 */
  remind: (id: any, opinion?: string) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/supervise/${id}/remind`, {
      method: 'POST',
      params: { opinion },
    }),
};

// ───────────── 公文统计 / 监控（odoc report & monitor） ─────────────
// 对应后端 WfOdocReportController。
export interface OdocStatisticVO {
  officalType?: number;
  total?: number;
  running?: number;
  approved?: number;
  rejected?: number;
  canceled?: number;
  suspended?: number;
  draft?: number;
}

export const odocReportApi = {
  statistics: (officalType?: number) =>
    request<ApiResponse<OdocStatisticVO[]>>(`${WORKFLOW}/odoc/report/statistics`, {
      method: 'GET',
      params: { officalType },
    }),
  monitorList: (query: OdocListQuery) =>
    request<ApiResponse<PageResult<OdocTodoVO>>>(`${WORKFLOW}/odoc/monitor/list`, {
      method: 'GET',
      params: query,
    }),
};

// ───────────── 公文基础数据：字典 / 意见模板 / 收发文单位 / 公共组 ─────────────
// 对应后端 WfOdocDictController / WfOdocOpinionController /
//        WfOdocReceiveUnitController / WfOdocReceiveGroupController。

export interface OdocDict {
  id?: string;
  dictType?: string;
  code?: string;
  name?: string;
  alias?: string;
  showOrder?: number;
  enabled?: number;
  isDefault?: number;
  extColor?: string;
  extNote?: string;
}
export const odocDictApi = {
  list: (dictType: string, enabledOnly = false) =>
    request<ApiResponse<OdocDict[]>>(`${WORKFLOW}/odoc/dict/${dictType}`, {
      method: 'GET',
      params: { enabledOnly },
    }),
  get: (dictType: string, code: string) =>
    request<ApiResponse<OdocDict>>(`${WORKFLOW}/odoc/dict/${dictType}/${code}`, { method: 'GET' }),
  save: (data: OdocDict) =>
    request<ApiResponse<OdocDict>>(`${WORKFLOW}/odoc/dict/save`, { method: 'POST', data }),
  remove: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/dict/${id}`, { method: 'DELETE' }),
};

export interface OdocOpinion {
  id?: string;
  defId?: any;
  phraseShort?: string;
  phrase?: string;
  isDefault?: number;
  showOrder?: number;
  enabled?: number;
}
export const odocOpinionApi = {
  list: (defId?: any) =>
    request<ApiResponse<OdocOpinion[]>>(`${WORKFLOW}/odoc/opinion/list`, {
      method: 'GET',
      params: { defId },
    }),
  save: (data: OdocOpinion) =>
    request<ApiResponse<OdocOpinion>>(`${WORKFLOW}/odoc/opinion/save`, { method: 'POST', data }),
  remove: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/opinion/${id}`, { method: 'DELETE' }),
};

export interface OdocReceiveUnit {
  id?: string;
  unitName?: string;
  unitCode?: string;
  superiorId?: any;
  unitLevel?: number;
  subcompanyId?: any;
  companyType?: number;
  isMain?: number;
  canStartChildRequest?: number;
  receiverIds?: string;
  showOrder?: number;
  enabled?: number;
  extNote?: string;
}
export const odocReceiveUnitApi = {
  list: (enabledOnly = false) =>
    request<ApiResponse<OdocReceiveUnit[]>>(`${WORKFLOW}/odoc/receive-unit/list`, {
      method: 'GET',
      params: { enabledOnly },
    }),
  children: (superiorId?: any) =>
    request<ApiResponse<OdocReceiveUnit[]>>(`${WORKFLOW}/odoc/receive-unit/children`, {
      method: 'GET',
      params: { superiorId },
    }),
  orgTree: () =>
    request<ApiResponse<any[]>>(`${WORKFLOW}/odoc/receive-unit/org-tree`, {
      method: 'GET',
    }),
  get: (id: any) =>
    request<ApiResponse<OdocReceiveUnit>>(`${WORKFLOW}/odoc/receive-unit/${id}`, { method: 'GET' }),
  save: (data: OdocReceiveUnit) =>
    request<ApiResponse<OdocReceiveUnit>>(`${WORKFLOW}/odoc/receive-unit/save`, { method: 'POST', data }),
  remove: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/receive-unit/${id}`, { method: 'DELETE' }),
};

export interface OdocReceiveGroup {
  id?: string;
  groupName?: string;
  unitIds?: string;
  showOrder?: number;
  enabled?: number;
  extNote?: string;
}
export const odocReceiveGroupApi = {
  list: (enabledOnly = false) =>
    request<ApiResponse<OdocReceiveGroup[]>>(`${WORKFLOW}/odoc/receive-group/list`, {
      method: 'GET',
      params: { enabledOnly },
    }),
  get: (id: any) =>
    request<ApiResponse<OdocReceiveGroup>>(`${WORKFLOW}/odoc/receive-group/${id}`, { method: 'GET' }),
  save: (data: OdocReceiveGroup) =>
    request<ApiResponse<OdocReceiveGroup>>(`${WORKFLOW}/odoc/receive-group/save`, { method: 'POST', data }),
  remove: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/receive-group/${id}`, { method: 'DELETE' }),
};

export interface OdocSetting {
  id?: string;
  isOpenOfd?: number;
  defaultLayoutFormat?: number;
  defaultMustTaohong?: number;
  defaultSealRequired?: number;
  defaultTaohongMouldId?: any;
  defaultProcessDefId?: string;
  /** 签章方案 0自研印章(本地) 1第三方电子签章 */
  sealMode?: number;
  sealEsignOrgId?: string;
  sealEsignDefaultSealId?: string;
  sealEsignNotifyUrl?: string;
  remark?: string;
}
export const odocSettingApi = {
  get: () => request<ApiResponse<OdocSetting>>(`${WORKFLOW}/odoc/setting`, { method: 'GET' }),
  save: (data: OdocSetting) =>
    request<ApiResponse<OdocSetting>>(`${WORKFLOW}/odoc/setting`, { method: 'POST', data }),
};

/** 可选签章方案 */
export interface OdocSealMode {
  value: number;
  label: string;
  /** 是否可选（未就绪时禁用并给出原因） */
  selectable?: boolean;
  reason?: string;
}

/** 电子签章方案配置（业务表设置 + Nacos 第三方接入参数合并视图） */
export interface OdocSealConfig {
  /** 签章方案 0自研印章(本地) 1第三方电子签章 */
  sealMode?: number;
  /** 方案标识 local / esign */
  vendor?: string;
  esignOrgId?: string;
  esignDefaultSealId?: string;
  esignNotifyUrl?: string;
  /** 第三方总开关（Nacos） */
  esignEnabled?: boolean;
  /** 第三方是否就绪 */
  esignReady?: boolean;
  esignHost?: string;
  esignAppIdMasked?: string;
  modes?: OdocSealMode[];
}
export const odocSealConfigApi = {
  get: () => request<ApiResponse<OdocSealConfig>>(`${WORKFLOW}/odoc/setting/seal`, { method: 'GET' }),
  save: (data: Partial<OdocSealConfig>) =>
    request<ApiResponse<OdocSealConfig>>(`${WORKFLOW}/odoc/setting/seal`, { method: 'POST', data }),
};

/** 流程设置里的签署方（对应 wf_odoc_process_set.seal_config.signers） */
export interface OdocSealSignerItem {
  /** 签署方类型 0个人 1企业 */
  signerType?: number;
  /** 签署顺序 */
  order?: number;
  /** 已有 e签宝账号时传（psnId / orgId） */
  accountId?: string;
  /** 个人账号（手机号） */
  psnAccount?: string;
  /** 个人姓名 */
  psnName?: string;
  /** 个人证件号 */
  psnIdCardNum?: string;
  /** 企业名称 */
  orgName?: string;
  /** 企业统一社会信用代码 */
  orgIdCardNum?: string;
  /** 指定印章ID */
  sealId?: string;
  /** 是否后台自动落章 */
  autoSign?: boolean;
}

/** 流程设置里的用印位置与签署方配置（seal_config JSON） */
export interface OdocSealConfigItem {
  /** 页码 */
  page?: number;
  /** 用印位置 X（毫米） */
  offsetX?: number;
  /** 用印位置 Y（毫米） */
  offsetY?: number;
  /** 章型 1个人签字 2单位公章 3时间戳 */
  sealType?: number;
  /** 签署方列表 */
  signers?: OdocSealSignerItem[];
}

/** 第三方印章（统一选项，屏蔽 local/esign 差异） */
export interface OdocSealOption {
  sealId?: string;
  sealName?: string;
  sealType?: string;
  orgId?: string;
  defaultSeal?: boolean;
  mode?: string;
}

/** 公文签署状态 */
export interface OdocSealStatus {  docId?: string;
  /** 用印方案 0自研印章(本地) 1第三方电子签章 */
  sealMode?: number;
  /** 0待发起 1进行中 2已完成 3已撤销 4已拒签 5已过期 9失败 */
  signStatus?: number;
  signStatusText?: string;
  signFlowId?: string;
  esignFlowId?: string;
  /** 签署链接（去签署） */
  signUrl?: string;
  /** 归档后的公文版本ID */
  archiveVersionId?: string;
  finished?: boolean;
}
export const odocEsignApi = {
  /** 按公文ID查签署状态 */
  status: (docId: string | number) =>
    request<ApiResponse<OdocSealStatus>>(`${WORKFLOW}/odoc/esign/status?docId=${docId}`, { method: 'GET' }),
  /** 按本地签署流程ID取签署链接 */
  signUrl: (signFlowId: string | number) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/esign/sign-url/${signFlowId}`, { method: 'GET' }),
  /** 查第三方可用印章列表 */
  seals: () => request<ApiResponse<OdocSealOption[]>>(`${WORKFLOW}/odoc/esign/seals`, { method: 'GET' }),
};

export interface OdocSecretRule {
  id?: string;
  targetType?: number;
  targetId?: any;
  secLevelFrom?: number;
  secLevelTo?: number;
  enabled?: number;
  remark?: string;
}
export const odocSecretRuleApi = {
  list: () => request<ApiResponse<OdocSecretRule[]>>(`${WORKFLOW}/odoc/secret-rule/list`, { method: 'GET' }),
  save: (data: OdocSecretRule) =>
    request<ApiResponse<OdocSecretRule>>(`${WORKFLOW}/odoc/secret-rule/save`, { method: 'POST', data }),
  remove: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/secret-rule/${id}`, { method: 'DELETE' }),
  check: (docSecretLevel: string, receiveUnitIds: string) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/secret-rule/check`, {
      method: 'POST',
      params: { docSecretLevel, receiveUnitIds },
    }),
  allowedUnits: (docSecretLevel?: string) =>
    request<ApiResponse<number[]>>(`${WORKFLOW}/odoc/secret-rule/allowed-units`, {
      method: 'GET',
      params: { docSecretLevel },
    }),
};

export interface OdocListSet {
  id?: string;
  listCode?: string;
  hiddenKeys?: string;
  enabled?: number;
}
export const odocListSetApi = {
  get: (listCode: string) =>
    request<ApiResponse<OdocListSet>>(`${WORKFLOW}/odoc/list-set`, { method: 'GET', params: { listCode } }),
  save: (data: OdocListSet) =>
    request<ApiResponse<OdocListSet>>(`${WORKFLOW}/odoc/list-set`, { method: 'POST', data }),
};

// ───────────── 公文文种转换（odoc doc-type-change） ─────────────
// 对应后端 WfOdocDocTypeChangeController。
export interface OdocDocTypeChange {
  id?: string;
  defId?: string;
  targetDefId?: string;
  targetOfficalType?: number;
  isDefault?: number;
  fieldMaps?: string;
  enabled?: number;
}

export interface OdocDocTypeChangeRevision {
  id?: string;
  instanceId?: string;
  defId?: string;
  targetDefId?: string;
  targetOfficalType?: number;
  reasons?: string;
  operatorId?: string;
  chanInstanceId?: string;
  createTime?: string;
}

export const odocDocTypeChangeApi = {
  setting: (defId: any) =>
    request<ApiResponse<OdocDocTypeChange[]>>(`${WORKFLOW}/odoc/doc-type-change/setting`, {
      method: 'GET',
      params: { defId },
    }),
  saveSetting: (data: OdocDocTypeChange) =>
    request<ApiResponse<OdocDocTypeChange>>(`${WORKFLOW}/odoc/doc-type-change/setting`, {
      method: 'POST',
      data,
    }),
  removeSetting: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/doc-type-change/setting/${id}`, { method: 'DELETE' }),
  assignment: (defId: any) =>
    request<ApiResponse<any>>(`${WORKFLOW}/odoc/doc-type-change/assignment`, {
      method: 'GET',
      params: { defId },
    }),
  saveAssignment: (data: any) =>
    request<ApiResponse<any>>(`${WORKFLOW}/odoc/doc-type-change/assignment`, { method: 'POST', data }),
  revision: (instanceId: any) =>
    request<ApiResponse<OdocDocTypeChangeRevision[]>>(`${WORKFLOW}/odoc/doc-type-change/revision`, {
      method: 'GET',
      params: { instanceId },
    }),
  submit: (data: { instanceId: any; targetDefId: any; reasons?: string }) =>
    request<ApiResponse<OdocDocTypeChangeRevision>>(`${WORKFLOW}/odoc/doc-type-change/submit`, {
      method: 'POST',
      data,
    }),
};

// ───────────── 公文交换（odoc exchange） ─────────────
// 对应后端 WfOdocExchangeController。
export interface OdocExchangeInner {
  id?: string;
  instanceId?: string;
  officalType?: number;
  /** 1发出 2接收 */
  direction?: number;
  targetUnit?: string;
  documentIdentifier?: string;
  issuedNum?: string;
  issuedUnit?: string;
  /** 0待接收 1已接收 2已退回 */
  exchangeStatus?: number;
  remark?: string;
  createTime?: string;
}

export interface OdocExchangeSetting {
  id?: string;
  platformCode?: string;
  platformName?: string;
  /** ws/ftp */
  type?: string;
  endpoint?: string;
  appKey?: string;
  appSecret?: string;
  enabled?: number;
}

export const odocExchangeApi = {
  innerSend: (data: { instanceId: any; targetUnits: string[]; remark?: string }) =>
    request<ApiResponse<OdocExchangeInner[]>>(`${WORKFLOW}/odoc/exchange/inner/send`, { method: 'POST', data }),
  innerList: (params: { direction?: number; officalType?: number; current?: number; size?: number }) =>
    request<ApiResponse<PageResult<OdocExchangeInner>>>(`${WORKFLOW}/odoc/exchange/inner/list`, {
      method: 'GET',
      params,
    }),
  innerReceive: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/exchange/inner/${id}/receive`, { method: 'POST' }),
  externalAvailable: () =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/exchange/external/available`, { method: 'GET' }),
  listSetting: () =>
    request<ApiResponse<OdocExchangeSetting[]>>(`${WORKFLOW}/odoc/exchange/external/setting`, {
      method: 'GET',
    }),
  saveSetting: (data: OdocExchangeSetting) =>
    request<ApiResponse<OdocExchangeSetting>>(`${WORKFLOW}/odoc/exchange/external/setting`, {
      method: 'POST',
      data,
    }),
  removeSetting: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/exchange/external/setting/${id}`, { method: 'DELETE' }),
  externalSend: (platformCode: string, instanceId: any) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/exchange/external/send`, {
      method: 'POST',
      params: { platformCode, instanceId },
    }),
};

// ───────────── 红头模板 / 套红（odoc mould & taohong） ─────────────
export interface OdocMould {
  id?: string;
  mouldName?: string;
  /** 1编辑 2套红 3打印 4版式 */
  mouldType?: number;
  fileId?: string;
  gbtProfileId?: string;
  docTypeCode?: string;
  defId?: string | null;
  enabled?: number;
}

export interface OdocBookmark {
  id?: string;
  mouldId?: string;
  name?: string;
  descript?: string;
  elementType?: string;
  showOrder?: number;
  /** 1=正文占位书签（套红时插入正文，不填字段） */
  isContent?: number;
}

export interface OdocTaohongInfo {
  docId?: string;
  hasUsedTemplet?: number;
  currentVersion?: OdocVersion;
  moulds?: OdocMould[];
  mustTaohong?: number;
}

export const mouldApi = {
  create: (params: { mouldName: string; mouldType: number; fileId: any; defId?: any; docTypeCode?: string }) =>
    request<ApiResponse<OdocMould>>(`${WORKFLOW}/odoc/mould/create`, { method: 'POST', params }),
  list: (defId?: any, mouldType?: number) =>
    request<ApiResponse<OdocMould[]>>(`${WORKFLOW}/odoc/mould/list`, {
      method: 'GET',
      params: { defId, mouldType },
    }),
  get: (mouldId: any) =>
    request<ApiResponse<OdocMould>>(`${WORKFLOW}/odoc/mould/${mouldId}`, { method: 'GET' }),
  remove: (mouldId: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/mould/${mouldId}`, { method: 'DELETE' }),
  extractBookmarks: (mouldId: any) =>
    request<ApiResponse<OdocBookmark[]>>(`${WORKFLOW}/odoc/mould/${mouldId}/extract-bookmarks`, {
      method: 'POST',
    }),
  bookmarks: (mouldId: any) =>
    request<ApiResponse<OdocBookmark[]>>(`${WORKFLOW}/odoc/mould/${mouldId}/bookmarks`, { method: 'GET' }),
  updateBookmarks: (mouldId: any, bookmarks: any[]) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/mould/${mouldId}/bookmarks`, {
      method: 'PUT',
      data: bookmarks,
    }),
  saveFieldMaps: (mouldId: any, defId: any, maps: any[]) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/mould/${mouldId}/field-maps`, {
      method: 'POST',
      params: { defId },
      data: maps,
    }),
  fieldMaps: (mouldId: any) =>
    request<ApiResponse<any[]>>(`${WORKFLOW}/odoc/mould/${mouldId}/field-maps`, { method: 'GET' }),
};

export const taohongApi = {
  /** 执行套红；fieldValues=表单字段值（键=字段名） */
  taohong: (docId: any, mouldId: any, fieldValues?: Record<string, any>) =>
    request<ApiResponse<OdocVersion>>(`${WORKFLOW}/odoc/taohong`, {
      method: 'POST',
      params: { docId, mouldId },
      data: fieldValues || {},
    }),
  cancel: (docId: any) =>
    request<ApiResponse<OdocVersion>>(`${WORKFLOW}/odoc/cancel-taohong`, {
      method: 'POST',
      params: { docId },
    }),
  info: (docId: any) =>
    request<ApiResponse<OdocTaohongInfo>>(`${WORKFLOW}/odoc/taohong-info`, {
      method: 'GET',
      params: { docId },
    }),
};

// ───────────── 流程建文设置（odoc process-set） ─────────────
export interface OdocProcessSet {
  id?: string;
  defId: any;
  /** 0非公文 1发文 2收文 3签报 */
  officalType?: number;
  docFieldKey?: string;
  docTitleFieldKey?: string;
  taohongNodeKey?: string;
  signatureNodeKeys?: string;
  cleanCopyNodeKeys?: string;
  printNodeKeys?: string;
  numberFieldKey?: string;
  defaultSecCategory?: any;
  isPermissionTemp?: number;
  taohongMouldId?: any;
  mustTaohong?: number;
  finalizeNodeKey?: string;
  layoutNodeKey?: string;
  signNodeKey?: string;
  /** 0不启用 12PDF 13OFD */
  layoutFormat?: number;
  ofdVendor?: string;
  sealRequired?: number;
  sealConfig?: string;
}

export const processSetApi = {
  get: (defId: any) =>
    request<ApiResponse<OdocProcessSet>>(`${WORKFLOW}/odoc/process-set`, {
      method: 'GET',
      params: { defId },
    }),
  save: (set: OdocProcessSet) =>
    request<ApiResponse<OdocProcessSet>>(`${WORKFLOW}/odoc/process-set`, {
      method: 'POST',
      data: set,
    }),
};

// ───────────── 文号（odoc number） ─────────────
export interface OdocNumber {
  id?: string;
  typeName?: string;
  prefix?: string;
  orgAbbrId?: any;
  yearReset?: number;
  yearPre?: string;
  yearEnd?: string;
  showYear?: number;
  serialPre?: string;
  serial?: number;
  digit?: number;
  fillZero?: number;
  defIds?: string;
  mouldIds?: string;
  /** 编号组成 JSON：分段配置 */
  composeJson?: string;
  /** 流水规则 JSON：流程/日期独立流水 */
  serialRuleJson?: string;
  /** 起始编号 JSON：按年/月起始流水 */
  startSerialJson?: string;
  isOpen?: number;
  isUsed?: number;
}

export const numberApi = {
  assign: (defId: any) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/number/assign`, { method: 'POST', params: { defId } }),
  preview: (defId: any) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/number/preview`, { method: 'GET', params: { defId } }),
  rules: (defId?: any) =>
    request<ApiResponse<OdocNumber[]>>(`${WORKFLOW}/odoc/number/rules`, { method: 'GET', params: { defId } }),
  createRule: (rule: OdocNumber) =>
    request<ApiResponse<OdocNumber>>(`${WORKFLOW}/odoc/number/rule`, { method: 'POST', data: rule }),
  updateRule: (rule: OdocNumber) =>
    request<ApiResponse<OdocNumber>>(`${WORKFLOW}/odoc/number/rule`, { method: 'PUT', data: rule }),
  removeRule: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/number/rule/${id}`, { method: 'DELETE' }),
  permission: () =>
    request<ApiResponse<Record<string, number>>>(`${WORKFLOW}/odoc/number/permission`, { method: 'GET' }),
};

// ───────────── 文号保留号（odoc number reserved） ─────────────
export interface OdocNumberSeq {
  id?: string;
  numberId?: any;
  defId?: any;
  formId?: any;
  yearId?: number;
  monthId?: number;
  dayId?: number;
  fieldId?: any;
  fieldValue?: string;
  supSubCompanyId?: any;
  subCompanyId?: any;
  departmentId?: any;
  serial?: number;
}

export const numberSeqApi = {
  list: (numberId: any, maintenance = false) =>
    request<ApiResponse<OdocNumberSeq[]>>(`${WORKFLOW}/odoc/number-seq/list`, {
      method: 'GET',
      params: { numberId, maintenance },
    }),
  save: (rows: OdocNumberSeq[], maintenance = false) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/number-seq/save`, {
      method: 'POST',
      params: { maintenance },
      data: rows,
    }),
};

export interface OdocNumberAbbr {
  id?: string;
  numberId?: any;
  abbrType?: string;
  bizKey?: string;
  name?: string;
  code?: string;
  enabled?: number;
}

export const numberAbbrApi = {
  list: (numberId: any) =>
    request<ApiResponse<OdocNumberAbbr[]>>(`${WORKFLOW}/odoc/number-abbr/list`, {
      method: 'GET',
      params: { numberId },
    }),
  save: (abbr: OdocNumberAbbr) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/number-abbr`, { method: 'POST', data: abbr }),
  remove: (id: any) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/number-abbr/${id}`, { method: 'DELETE' }),
};

export interface OdocNumberReserved {
  id?: string;
  numberId?: any;
  serial?: number;
  description?: string;
  hasUsed?: number;
  hasDeleted?: number;
  reservedBy?: any;
  expireTime?: string;
}

export const numberFormApi = {
  assign: (instanceId: any, force = false, oldReservedId?: any) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/number/form/assign`, {
      method: 'POST',
      params: { instanceId, force, oldReservedId },
    }),
  change: (instanceId: any, number: string, oldReservedId?: any, reservedId?: any) =>
    request<ApiResponse<string>>(`${WORKFLOW}/odoc/number/form/change`, {
      method: 'POST',
      params: { instanceId, number, oldReservedId, reservedId },
    }),
  reserved: (defId: any) =>
    request<ApiResponse<OdocNumberReserved[]>>(`${WORKFLOW}/odoc/number/form/reserved`, {
      method: 'GET',
      params: { defId },
    }),
};

export const numberReservedApi = {
  preview: (numberId: any, flowCodes: string) =>
    request<ApiResponse<string[]>>(`${WORKFLOW}/odoc/number-reserved/preview`, {
      method: 'GET',
      params: { numberId, flowCodes },
    }),
  list: (numberId: any, maintenance = false) =>
    request<ApiResponse<OdocNumberReserved[]>>(`${WORKFLOW}/odoc/number-reserved/list`, {
      method: 'GET',
      params: { numberId, maintenance },
    }),
  reserve: (
    numberId: any,
    startSerial: number,
    endSerial: number,
    expireTime?: string,
    description?: string,
    maintenance = false,
  ) =>
    request<ApiResponse<number>>(`${WORKFLOW}/odoc/number-reserved`, {
      method: 'POST',
      params: { numberId, startSerial, endSerial, expireTime, description, maintenance },
    }),
  release: (id: any, maintenance = false) =>
    request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/number-reserved/${id}`, {
      method: 'DELETE',
      params: { maintenance },
    }),
};

// ───────────── AI 增强 L1（智能排版/范文/敏感词） ─────────────
export interface OdocLayoutRule {
  elementType?: string;
  label?: string;
  fontFamily?: string;
  fontSizePt?: number;
  align?: string;
  xMm?: number;
  yMm?: number;
  widthMm?: number;
  heightMm?: number;
  required?: boolean;
  dataKey?: string;
}
export interface OdocSample {
  docType?: string;
  docTypeName?: string;
  title?: string;
  body?: string;
}
export interface OdocSensitiveHit {
  word?: string;
  category?: string;
  index?: number;
}

export const aiApi = {
  layout: (docTypeCode?: string) =>
    request<ApiResponse<any>>(`${WORKFLOW}/odoc/ai/layout`, { method: 'GET', params: { docTypeCode } }),
  layoutRules: (docTypeCode?: string) =>
    request<ApiResponse<OdocLayoutRule[]>>(`${WORKFLOW}/odoc/ai/layout-rules`, {
      method: 'GET',
      params: { docTypeCode },
    }),
  samples: (docTypeCode?: string) =>
    request<ApiResponse<OdocSample[]>>(`${WORKFLOW}/odoc/ai/samples`, { method: 'GET', params: { docTypeCode } }),
  sensitiveCheck: (text: string) =>
    request<ApiResponse<OdocSensitiveHit[]>>(`${WORKFLOW}/odoc/ai/sensitive-check`, {
      method: 'POST',
      params: { text },
    }),
};

// ───────────── 版式文件 / 电子签章（odoc layout & seal，L2） ─────────────
export interface OdocLayoutFile {
  id?: string;
  docId?: string;
  srcVersionId?: string;
  /** 12PDF 13OFD */
  format?: number;
  fileId?: string;
  vendor?: string;
  layoutStage?: number;
  isFinal?: number;
}
export interface OdocSeal {
  id?: string;
  docId?: string;
  layoutFileId?: string;
  signerId?: string;
  sealType?: number;
  page?: number;
  offsetX?: number;
  offsetY?: number;
  vendor?: string;
  vendorSealId?: string;
  sealFileId?: string;
  certSn?: string;
  algorithm?: string;
  tsaToken?: string;
  status?: number;
  signTime?: string;
  verifyTime?: string;
  verifyResult?: string;
}

/** 版式文件内容原始地址（浏览器直连预览/下载）。须先经签名端点换取带 token 的 URL，闭合 DOC-P0-4 */
export const odocLayoutContentUrl = async (layoutFileId: any): Promise<string> => {
  const r = await request<any>(`${WORKFLOW}/odoc/sign-url?type=layout&id=${layoutFileId}`);
  return typeof r === 'string' ? r : r?.data;
};

export const layoutApi = {
  available: () => request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/layout/available`, { method: 'GET' }),
  fontCheck: () =>
    request<
      ApiResponse<{ font?: string; usage?: string; required?: boolean; available?: boolean; note?: string }[]>
    >(`${WORKFLOW}/odoc/font-check`, { method: 'GET' }),
  to: (docId: any, srcVersionId: any, format: number) =>
    request<ApiResponse<OdocLayoutFile>>(`${WORKFLOW}/odoc/layout/to`, {
      method: 'POST',
      params: { docId, srcVersionId, format },
    }),
  list: (docId: any) =>
    request<ApiResponse<OdocLayoutFile[]>>(`${WORKFLOW}/odoc/layout/list`, { method: 'GET', params: { docId } }),
};

export const sealApi = {
  available: () => request<ApiResponse<boolean>>(`${WORKFLOW}/odoc/seal/available`, { method: 'GET' }),
  sign: (docId: any, layoutFileId: any, req: { sealType?: number; page?: number; offsetX?: number; offsetY?: number; signerName?: string }) =>
    request<ApiResponse<OdocSeal>>(`${WORKFLOW}/odoc/seal/sign`, {
      method: 'POST',
      params: { docId, layoutFileId },
      data: req,
    }),
  verify: (sealId: any) =>
    request<ApiResponse<OdocSeal>>(`${WORKFLOW}/odoc/seal/verify/${sealId}`, { method: 'POST' }),
  list: (docId: any) =>
    request<ApiResponse<OdocSeal[]>>(`${WORKFLOW}/odoc/seal/list`, { method: 'GET', params: { docId } }),
};

// ───────────── 自由流程（P0+P1+P2） ─────────────
/** 流转设定中的单个步骤行 */
export interface FreeFlowStep {
  flowOrder?: number;
  nodeName?: string;
  /** 办理人ID：雪花 ID 用字符串承载（禁止 Number 转换），后端 Jackson 转为 Long */
  operatorIds?: (number | string)[];
  signType?: number;
  isFinalize?: boolean;
  mustTaohong?: boolean;
  parallelGroup?: string;
  extJson?: string;
}

/** 下一步候选节点（服务端白名单下发，前端不可伪造） */
export interface NextNodeCandidate {
  nodeKey: string;
  nodeName: string;
  selectable: boolean;
  disabledReason?: string;
  allowedUserIds?: number[];
  assigneeEditable?: boolean;
  signTypeDefault?: number;
}

export interface NextNodesResult {
  freeFlow: boolean;
  currentNodeKey: string;
  appointFlowMode: number;
  poolSize: number;
  nodes: NextNodeCandidate[];
}

/** 步骤编排回显（含乐观锁 version 与池容量） */
export async function getFreeFlowSteps(instId: string | number) {
  return request<ApiResponse<{ steps: FreeFlowStep[]; version: number; poolSize: number }>>(
    `${WORKFLOW}/free-flow/steps`,
    { method: 'GET', params: { instId } },
  );
}

/** 整包保存步骤（服务端单事务 + version 乐观锁 + saveToken 幂等） */
export async function saveFreeFlowSteps(data: {
  instId: string | number;
  steps: FreeFlowStep[];
  version?: number;
  saveToken?: string;
}) {
  return request<ApiResponse<number>>(`${WORKFLOW}/free-flow/save`, { method: 'POST', data });
}

/** 下一步候选节点；非自由实例返回 freeFlow=false，前端回落既有链路 */
export async function getNextNodes(taskId: string | number) {
  return request<ApiResponse<NextNodesResult>>(`${WORKFLOW}/free-flow/next-nodes`, {
    method: 'GET',
    params: { taskId },
    skipErrorHandler: true,
  });
}
