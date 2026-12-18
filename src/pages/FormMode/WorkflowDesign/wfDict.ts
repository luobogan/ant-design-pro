/**
 * 流程设计器共用字典与常量。
 *
 * 节点信息列表化后，NodeInfoPanel / NodeMoreModal / LinkInfoPanel 都会用到这些枚举，
 * 集中在此避免各面板重复定义、取值漂移（语义按的 workflow 字典）。
 */

/** 通用字典项（value 允许数字或字符串：节点类型为数字，操作菜单/表单内容为字符串） */
export interface DictItem {
  value: any;
  label: string;
  /** 下拉中置灰不可选（用于「暂时屏蔽」某选项，同时保留存量值的正确回显） */
  disabled?: boolean;
}

/** 节点类型 */
export const NODE_TYPES: DictItem[] = [
  { value: 0, label: '创建' },
  { value: 1, label: '审批' },
  { value: 2, label: '提交' },
  { value: 3, label: '归档' },
  { value: 5, label: '等待' },
  { value: 6, label: '自动处理' },
  // 网关：saveBpmn 会把画布网关也建成节点，使「节点→网关」「网关→节点」每条物理连线
  // 各存一条出口（不再折叠成「节点→节点」），每条线都能独立查看 / 配置出口信息。
  { value: 7, label: '网关' },
];

/** 会签方式（审批/提交节点适用） */
export const SIGN_ORDERS: DictItem[] = [
  { value: 0, label: '或签（非会签）' },
  { value: 1, label: '会签' },
  { value: 2, label: '依次逐个处理' },
  { value: 3, label: '抄送（不需提交）' },
  { value: 4, label: '抄送（需提交）' },
];

/** 节点属性（分叉合并规则） */
export const MERGE_TYPES: DictItem[] = [
  { value: 0, label: '一般' },
  { value: 1, label: '分叉起始点' },
  { value: 2, label: '分叉中间点' },
  { value: 3, label: '通过分支数合并' },
  { value: 4, label: '指定通过分支合并' },
  { value: 5, label: '比例合并' },
];

/** 操作者对象类型（按OperatorDBType） */
export const OP_TYPES: DictItem[] = [
  { value: 3, label: '人员' },
  { value: 1, label: '部门' },
  { value: 2, label: '角色' },
  { value: 58, label: '岗位' },
  { value: 4, label: '所有人' },
  { value: 17, label: '创建人本人' },
  { value: 18, label: '创建人上级' },
  { value: 19, label: '本部门' },
];

/** 操作者范围（不含下级 / 含下级 …） */
export const BHXJ: DictItem[] = [
  { value: 0, label: '本部' },
  { value: 1, label: '含下级' },
  { value: 2, label: '含上级' },
  { value: 3, label: '逐级向上' },
];

/**
 * 节点「操作菜单」可选操作（按节点操作菜单设置）。
 *
 * ⚠️ 后端只认 code（字符串），新增操作只需在此登记 + 对应页面实现按钮；
 * 「保存」= 只把表单存下来、不提交不推进（既有规范 新建流程的「保存」语义）。
 */
/**
 * 办理页菜单码 → 真实动作的映射（纯函数，可单测）。
 *
 * <p>把"菜单码显示什么按钮"和"点了实际干什么"解耦，避免办理页里散落的硬编码数组
 * 互相漂移（曾经因此把未接入的码兜底成催办）。</p>
 *
 * - direct：无需弹窗、直接执行的动作
 * - modal：需要先打开选人/设置弹窗的动作
 * - alias：语义别名，按 canonical 指向的码执行（transfer/deliver → forward 转办）
 * - unsupported：未接入，办理页应给出提示而不是兜底成其它动作
 */
export type MenuActionKind = 'direct' | 'modal' | 'alias' | 'unsupported';
export interface MenuActionResolution {
  kind: MenuActionKind;
  /** 实际执行的动作码（alias 时是 canonical 码） */
  action: string;
}

export function resolveMenuAction(code: string): MenuActionResolution {
  // 直接执行（无需选人）
  if (['submit', 'save', 'reject', 'urge', 'print', 'opinion',
    'consultReply', 'consultRetract', 'timeoutSet'].includes(code)) {
    return { kind: 'direct', action: code };
  }
  // 需弹窗选人 / 设置
  if (['forward', 'sign', 'circulate', 'attach',
    'consult', 'consultFb', 'consultNoFb', 'consultTransfer'].includes(code)) {
    return { kind: 'modal', action: code };
  }
  // 抄送收回（对齐 E9 转发收回）：forwardRetract 为兼容别名，统一落到 circulateRetract 专用弹窗
  if (code === 'circulateRetract' || code === 'forwardRetract') {
    return { kind: 'modal', action: 'circulateRetract' };
  }
  // 语义别名：与 forward 同义（后端均走 WfTaskServiceImpl.forward 转办）
  if (code === 'transfer' || code === 'deliver') {
    return { kind: 'alias', action: 'forward' };
  }
  return { kind: 'unsupported', action: code };
}

export const MENUS_OPTIONS: DictItem[] = [
  { value: 'submit', label: '提交' },
  { value: 'save', label: '保存' },
  { value: 'reject', label: '退回' },
  // code=forward 后端语义是「转办」（替换办理人、原人退出；见 WfTaskServiceImpl.forward），标签按真实语义呈现
  { value: 'forward', label: '转办' },
  { value: 'forwardRetract', label: '转发收回' },
  // 抄送收回（对齐 E9 forwardback；forwardRetract 为兼容别名，两者都指向同一能力）
  { value: 'circulateRetract', label: '抄送收回' },
  // 语义别名：transfer/deliver 与 forward 同义（后端均走 WfTaskServiceImpl.forward 转办）；
  // 保留 code 是为兼容存量 ext_json 配置，办理页按别名映射到 forward 执行。
  { value: 'transfer', label: '转办（别名）' },
  { value: 'deliver', label: '转交（别名）' },
  { value: 'sign', label: '加签' },
  // code=circulate 后端语义是「抄送/转发」（写 wf_ext_task、原任务不动），标签按真实语义呈现
  { value: 'circulate', label: '转发/抄送' },
  { value: 'circulateFb', label: '传阅（需反馈）' },
  { value: 'circulateNoFb', label: '传阅（不需反馈）' },
  { value: 'consult', label: '意见征询' },
  { value: 'consultFb', label: '意见征询（需反馈）' },
  { value: 'consultNoFb', label: '意见征询（不需反馈）' },
  { value: 'consultReply', label: '征询回复' },
  { value: 'consultRetract', label: '征询收回' },
  { value: 'consultTransfer', label: '征询转办' },
  { value: 'opinion', label: '填写意见' },
  { value: 'attach', label: '附件' },
  { value: 'print', label: '打印' },
  { value: 'printLog', label: '打印日志' },
  { value: 'urge', label: '催办' },
  { value: 'timeoutSet', label: '超时设置' },
  // 设计期配置类：flowSet 语义待业务确认（无办理页独立实现）；
  // submitToReject 的功能已内嵌在退回弹窗（resubmitMode），办理页无需独立按钮。
  { value: 'flowSet', label: '流转设定（设计期）' },
  { value: 'submitToReject', label: '提交至退回节点（退回弹窗内）' },
  { value: 'read', label: '查看' },
  { value: 'withdraw', label: '撤回' },
  { value: 'stop', label: '终止' },
  { value: 'custom', label: '自定义操作' },
];

/**
 * 节点「操作菜单」的**默认启用项**（新建节点 / 未配置时的预勾选，以及弹窗「恢复默认」）。
 *
 * <p>取值 = 提交 + 保存 + 退回 + 转发：按新建流程的常规动作集
 * （可先保存草稿、可转交他人、可退回、最终提交）。其余操作默认不启用，按需在弹窗里勾选。</p>
 *
 * ⚠️ 顺序即显示顺序（菜单弹窗里可再拖动调整；置顶按钮把选中项移到最前）。
 */
export const DEFAULT_MENUS: string[] = ['submit', 'save', 'reject', 'forward'];

/**
 * 节点「操作菜单」的**必填（不可取消）项**。
 *
 * <p>这两项是节点能正常工作的<b>最低动作集</b>，缺任一项该节点就不可用，因此在菜单设置里
 * 不可取消勾选，且在生成新流程 / 新建节点时<b>自动默认添加</b>：</p>
 * <ul>
 *   <li><b>submit 提交</b>：唯一的写操作与推进入口。没有它，发起页会只剩「返回」，
 *       流程无法发起、审批人无法流转（正式发起页曾因菜单判定问题整排按钮消失）。</li>
 *   <li><b>save 保存</b>：存草稿的固有能力。没有它，用户填到一半无法留存，只能一次填完。</li>
 * </ul>
 *
 * <p>其余操作（退回/转发/转办…）均为可选增强，按需勾选即可。</p>
 *
 * ⚠️ 与 {@link DEFAULT_MENUS} 的区别：DEFAULT_MENUS 是「默认勾选建议」（可取消，含退回/转发），
 * 本集合是「强制保留项」（不可取消）。二者都参与新建节点的默认值生成。
 */
export const REQUIRED_MENUS: string[] = ['submit', 'save'];

/**
 * 第二套菜单「其他流程参与人」的操作主体字典。
 * 与第一套（节点操作者本人）正交：同一菜单 code 可对不同主体配不同反馈控制。
 */
export const OPERATOR_TYPES: DictItem[] = [
  { value: 0, label: '节点操作者' },
  { value: 1, label: '抄送接收人' },
  { value: 2, label: '转发接收人' },
  { value: 3, label: '意见征询接收人' },
  { value: 4, label: '督办人' },
  { value: 5, label: '监控人' },
  { value: 6, label: '传阅接收人' },
];

/** 反馈控制三态：0=需反馈 1=统一不需反馈 2=操作者选择 */
export const FEEDBACK_CONTROLS: DictItem[] = [
  { value: 0, label: '需反馈' },
  { value: 1, label: '统一不需反馈' },
  { value: 2, label: '操作者选择' },
];

/**
 * 第二套菜单候选 code：接收人侧的批注/回复/批示动作。
 * 这些 code 与第一套 MENUS_OPTIONS 共用键空间，但走独立的 participantItems 存储与守门。
 */
export const PARTICIPANT_MENU_OPTIONS: DictItem[] = [
  { value: 'comment', label: '批注' },
  { value: 'reply', label: '回复' },
  { value: 'instruct', label: '批示' },
  { value: 'forwardComment', label: '转发批注' },
  { value: 'ccComment', label: '抄送批注' },
  { value: 'consultReply', label: '征询回复' },
  { value: 'circulateComment', label: '传阅批注' },
];

/** 节点「前/后附加操作」类型（按节点前后附加操作） */
export const EXTRA_OPERATE_TYPES: DictItem[] = [
  { value: 'none', label: '无' },
  { value: 'fieldAssign', label: '字段赋值' },
  // 按「外部接口 → 自定义接口动作」：选用「注册自定义接口」里登记的 Java 动作类
  { value: 'customAction', label: '自定义接口动作' },
  { value: 'updateTable', label: '更新业务表' },
  { value: 'callApi', label: '调用接口(HTTP)' },
  { value: 'sendMsg', label: '发送消息' },
  { value: 'script', label: '自定义脚本' },
];

/** 附加操作执行失败时的处理（按附加操作失败处理） */
export const FAIL_MODES: DictItem[] = [
  { value: 'continue', label: '继续' },
  { value: 'stop', label: '中断' },
];

/**
 * 「流程异常处理」的流转兜底方式（按`exceptionHandleWay`）。
 *
 * <p>语义 = <b>下一节点解析不到操作者时怎么办</b>，与「附加操作失败策略」（{@link FAIL_MODES}）
 * 是不同的两件事，二者共存于 `settings.exceptionHandle` 对象内：`way/enabled/targetNodeKey` 管流转兜底，
 * `mode` 管附加操作失败策略。</p>
 */
export const EXCEPTION_FALLBACK_WAYS: DictItem[] = [
  { value: 1, label: '自动流转至下一节点' },
  { value: 2, label: '提交至指定节点' },
  { value: 3, label: '由用户指定操作者' },
];

/**
 * 意见类型选项（按`viewtype_*` 系列）。
 *
 * <p>两处复用：① 节点「意见显示类型」开关（`settings.formContent.vt`，见第十三章）；
 * ② 打印「显示类型」（`settings.printSet.viewType`，额外支持 {@link PRINT_VIEW_TYPE_OLD}）。</p>
 *
 * <p>`value` 即 既有规范 的键名（去掉 `viewtype_` 前缀前的语义），保持与后端一致。</p>
 */
export const OPINION_TYPE_OPTIONS: DictItem[] = [
  { value: 'approve', label: '提交' },
  { value: 'realize', label: '批准' },
  { value: 'forward', label: '转发' },
  { value: 'postil', label: '转发批注' },
  { value: 'handleForward', label: '转办' },
  { value: 'takingOpinions', label: '意见征询' },
  { value: 'tpostil', label: '意见征询回复' },
  { value: 'takForward', label: '征询转办' },
  { value: 'endTak', label: '结束征询' },
  { value: 'recipient', label: '抄送' },
  { value: 'rpostil', label: '抄送批注' },
  { value: 'reject', label: '退回' },
  { value: 'superintend', label: '督办' },
  { value: 'over', label: '强制归档' },
  { value: 'intervenor', label: '流程干预' },
  { value: 'chuanyue', label: '传阅' },
  { value: 'chuanyueRec', label: '传阅批注' },
  { value: 'withdraw', label: '撤回' },
];

/** 打印显示类型的特殊值（按`printviewtype=oldvalue`：沿用显示模板的显示类型） */
export const PRINT_VIEW_TYPE_OLD = 'oldvalue';

/**
 * 打印流转意见（按`printflowcomment`）。
 *
 * <p>0 = 始终不打印；1 = 流转意见放入模板时不打印（默认）；2 = 始终打印。</p>
 */
export const PRINT_FLOW_COMMENTS: DictItem[] = [
  { value: 0, label: '始终不打印' },
  { value: 1, label: '流转意见放入模板时不打印' },
  { value: 2, label: '始终打印' },
];

/** 打印意见显示方式（按`printshowtype`）：0 只显示最后一次 / 1 显示全部 */
export const PRINT_SHOW_TYPES: DictItem[] = [
  { value: 0, label: '只显示最后一次签字意见' },
  { value: 1, label: '显示全部签字意见' },
];

/** 打印意见分栏列数（按`PRINTREMARKCOLUMN`）：1 / 2 / 3 */
export const PRINT_REMARK_COLUMNS: DictItem[] = [
  { value: 1, label: '1 列' },
  { value: 2, label: '2 列' },
  { value: 3, label: '3 列' },
];

/**
 * 节点「表单内容」显示模式（按节点表单内容）。
 *
 * ⚠️ 本系统**暂时屏蔽「普通模式」**：仍保留下拉项（否则存量节点存的 `normal` 会回显成
 * 英文原文），但置灰不可选。需要恢复时：把该项 `disabled` 去掉、label 改回「普通模式」即可。
 */
export const FORM_CONTENT_OPTIONS: DictItem[] = [
  { value: 'normal', label: '普通模式（已屏蔽）', disabled: true },
  { value: 'custom', label: '节点布局' },
];

/**
 * 「指定流转」模式位（按`SelectNextFlowMode`）。
 * 1 = 用户指定节点和操作者；2 = 用户指定节点、操作者取节点设置。
 */
export const SELECT_NEXT_FLOW_MODES: DictItem[] = [
  { value: 1, label: '指定节点和操作者' },
  { value: 2, label: '仅指定节点' },
  { value: 3, label: '多目标（并行扇出）' },
];

/** 字段权限：0隐藏 1只读 2可编辑 3必填（按fieldattr） */
export const PERM_OPTIONS: DictItem[] = [
  { value: 0, label: '隐藏' },
  { value: 1, label: '只读' },
  { value: 2, label: '可编辑' },
  { value: 3, label: '必填' },
];

export const dictLabel = (dict: DictItem[], value: any, fallback = '-') =>
  dict.find((d) => d.value === value)?.label ?? fallback;

/** 字段作用域展示名：main → 主表，dt1 → 明细表1 */
export const scopeLabel = (s: string) =>
  s === 'main' ? '主表' : `明细表${String(s).replace('dt', '')}`;
