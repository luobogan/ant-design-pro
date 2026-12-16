import { WfProcessNode } from '@/services/workflow';
import {
  DEFAULT_MENUS,
  EXCEPTION_FALLBACK_WAYS,
  EXTRA_OPERATE_TYPES,
  FAIL_MODES,
  MENUS_OPTIONS,
  PARTICIPANT_MENU_OPTIONS,
  REQUIRED_MENUS,
  SELECT_NEXT_FLOW_MODES,
} from './wfDict';

/**
 * 节点「设置项」的 schema 定义（单一来源）。
 *
 * 按「流转设置 → 节点信息」的每一项（外部系统同类实现）：
 * 节点名称 / 操作者 / 表单内容 / 操作菜单 / 节点前附加操作 / 节点后附加操作 /
 * 签字意见设置 / 标题显示设置 / 子流程设置 / 流程异常处理 / 表单日志查看范围 /
 * 指定流转 / 超时设置。
 *
 * 统一存到 `wf_process_node.ext_json.settings`。这里只描述 schema，
 * 渲染由 `NodeDetail`（纵向面板）与 `NodeInfoTable`（可编辑列表）+ `NodeSettingModal`（弹窗）共用。
 */
/**
 * 控件类型。
 * `nodeMultiSelect`：多选，但**选项来自当前流程的节点列表**（运行时由 NodeSettingModal 注入），
 * 用于「表单日志查看范围 → 可见节点集合」这类需要引用其它节点的场景。
 */
export type SettingFieldType =
  | 'switch'
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'radio'
  | 'multiSelect'
  | 'nodeMultiSelect'
  | 'nodeSelect'
  | 'targets';

export interface SettingField {
  name: string;
  label: string;
  type: SettingFieldType;
  options?: { label: string; value: any }[];
  placeholder?: string;
}

export interface SettingDef {
  key: string;
  label: string;
  fields: SettingField[];
}

export const SETTING_DEFS: SettingDef[] = [
  {
    key: 'operateMenu',
    label: '操作菜单',
    fields: [{ name: 'menus', label: '可用操作', type: 'multiSelect', options: MENUS_OPTIONS }],
  },
  {
    key: 'preOperate',
    label: '节点前附加操作',
    // 按：附加操作是**多条列表**（新增/编辑/删除/拖动排序/启用），由 NodeExtraOperateModal 专用弹窗承载。
    // 这里只声明「是否已配置」判定所需字段：settings.preOperate.items 为非空数组即为已配置。
    fields: [{ name: 'items', label: '附加操作', type: 'text' }],
  },
  {
    key: 'postOperate',
    label: '节点后附加操作',
    fields: [{ name: 'items', label: '附加操作', type: 'text' }],
  },
  {
    key: 'signOpinion',
    label: '签字意见设置',
    fields: [
      {
        name: 'mustInput',
        label: '意见必填',
        type: 'select',
        options: [
          { value: 'never', label: '从不要求' },
          { value: 'all', label: '所有操作必填' },
          { value: 'byOperation', label: '仅指定操作必填' },
        ],
      },
      {
        name: 'mustInputOperations',
        label: '必填操作类型',
        type: 'multiSelect',
        options: MENUS_OPTIONS,
      },
      { name: 'hideInput', label: '输入框不显示', type: 'switch' },
      { name: 'hideArea', label: '意见区域不显示', type: 'switch' },
      {
        name: 'viewNodeMode',
        label: '意见显示范围',
        type: 'select',
        options: [
          { value: 'all', label: '全部可见' },
          { value: 'none', label: '全不可见' },
          { value: 'list', label: '仅指定节点可见' },
        ],
      },
      { name: 'viewNodeKeys', label: '可见节点集合', type: 'nodeMultiSelect' },
      { name: 'notSeeEachOther', label: '同节点互不可见', type: 'switch' },
      { name: 'feedback', label: '意见反馈', type: 'switch' },
      { name: 'nullNotFeedback', label: '意见为空不反馈', type: 'switch' },
      { name: 'template', label: '默认意见模板', type: 'textarea', placeholder: '如：同意' },
    ],
  },
  {
    key: 'titleDisplay',
    label: '标题显示设置',
    fields: [
      { name: 'template', label: '标题模板', type: 'text', placeholder: '如：{创建人}的{表单名称}' },
    ],
  },
  {
    key: 'subflow',
    label: '子流程设置',
    fields: [
      { name: 'flowKey', label: '子流程Key', type: 'text' },
      {
        name: 'trigger',
        label: '触发时机',
        type: 'select',
        options: [
          { label: '提交后', value: 'afterSubmit' },
          { label: '归档后', value: 'afterArchive' },
        ],
      },
      {
        name: 'allEndBeforeSubmit',
        label: '全部归档才能提交（阻塞主流程归档）',
        type: 'switch',
      },
      {
        name: 'dataSummary',
        label: '归档后汇总数据到主流程',
        type: 'switch',
      },
      {
        name: 'autoForward',
        label: '全部归档后自动流转主流程',
        type: 'switch',
      },
      {
        name: 'remindEnabled',
        label: '全部归档后提醒',
        type: 'switch',
      },
      {
        name: 'remindTypes',
        label: '提醒方式',
        type: 'checkboxGroup',
        options: [
          { label: '流程提醒', value: 'sys' },
          { label: '短信', value: 'ml' },
          { label: '邮件', value: 'sm' },
        ],
      },
      {
        name: 'remindBeforeOperator',
        label: '提醒对象：节点操作者本人',
        type: 'switch',
      },
      { name: 'remindPersons', label: '提醒对象：指定人员ID（逗号分隔）', type: 'text' },
      { name: 'isRead', label: '主流程可查看子流程意见', type: 'switch' },
      { name: 'isReadNodes', label: '主流程可查看的子流程节点Key（逗号分隔，空=全部）', type: 'text' },
      { name: 'isReadMainWf', label: '子流程可查看主流程意见', type: 'switch' },
      { name: 'isReadMainWfNodes', label: '子流程可查看的主流程节点Key（逗号分隔，空=全部）', type: 'text' },
      { name: 'isReadParallelWf', label: '子流程可查看平行流程意见', type: 'switch' },
      { name: 'isReadParallelWfNodes', label: '子流程可查看的平行流程节点Key（逗号分隔，空=全部）', type: 'text' },
      {
        name: 'rules',
        label: '多条子流程规则（JSON数组，优先于上方单条配置）',
        type: 'textarea',
        placeholder: '[{"nodeKey":"","flowKey":"child","trigger":"afterSubmit","condition":"amount&gt;1000","fieldMap":"childTitle=${title}","dataSummary":"主字段=子字段;total=${amount}"}]。fieldMap: 子字段=${父字段}；dataSummary: 主字段=子字段；condition: 字段=值',
      },
    ],
  },
  {
    // 表单日志查看范围（与签字意见显示范围 signOpinion.viewNodeMode 是「两个独立 key」，互不影响）。
    // 三态语义（与签字意见显示范围统一）：all=全部可见 / none=全不可见 / list=仅指定节点。
    // ⚠️ 边界：未配置（或 scope=all）= 全部可见；显式 none = 全不可见；二者不可混淆。
    // 旧值 { scope: 'node' } 降级兼容为「仅当前节点」；{ scope: 'all'|'self' } 降级为不限制。
    key: 'formLogScope',
    label: '表单日志查看范围',
    fields: [
      {
        name: 'scope',
        label: '可见范围',
        type: 'radio',
        options: [
          { value: 'all', label: '全部可见' },
          { value: 'list', label: '仅指定节点' },
          { value: 'none', label: '全部不可见' },
        ],
      },
      {
        name: 'nodeKeys',
        label: '可见节点',
        type: 'nodeMultiSelect',
        placeholder: '范围为「仅指定节点」时选择可见节点',
      },
    ],
  },
  {
    // 按流转异常处理：useExceptionHandle（开关）/ exceptionHandleWay（兜底方式）/ flowToAssignNode（目标节点）。
    // ⚠️ 与同对象内的 mode（附加操作失败策略）语义不同、可同时配置，互不干扰：
    //    enabled/way/targetNodeKey =「下一节点解析不到操作者怎么办」（后端 WfNodeSettingsUtil.exceptionFallbackWay 消费）；
    //    mode                      =「节点附加操作 / 子流程执行失败时继续还是中断」（后端 NodeActionExecutor 消费）。
    key: 'exceptionHandle',
    label: '流程异常处理',
    fields: [
      { name: 'enabled', label: '启用流转异常处理', type: 'switch' },
      { name: 'way', label: '处理方式', type: 'radio', options: EXCEPTION_FALLBACK_WAYS },
      {
        name: 'targetNodeKey',
        label: '目标节点',
        type: 'nodeSelect',
        placeholder: '处理方式为「提交至指定节点」时必填',
      },
      { name: 'mode', label: '附加操作失败时', type: 'radio', options: FAIL_MODES },
    ],
  },
  {
    // 按SelectNextFlowMode：1=指定节点和操作者，2=仅指定节点（操作者取节点设置）
    key: 'appointFlow',
    label: '指定流转',
    fields: [
      { name: 'mode', label: '模式', type: 'select', options: SELECT_NEXT_FLOW_MODES },
      { name: 'target', label: '目标节点Key', type: 'text', placeholder: '模式1/2：用户提交时手选或填写的目标节点（可留空）' },
      {
        name: 'targets',
        label: '多目标（模式3）',
        type: 'targets',
        placeholder: '模式3：提交时并行扇出到以下节点（仅提交时生效，退回不适用）',
      },
    ],
  },
  {
    // 按hasSecondAuth：处理该节点前要求重新校验密码
    key: 'secondAuth',
    label: '二次认证设置',
    fields: [{ name: 'required', label: '需要二次认证', type: 'switch' }],
  },
  {
    // E9「二次验证及数据保护」的后一半：节点级字段保护 + 签字意见保护。
    // 配置存 ext_json.settings.dataProtect，不新增 wf: 扩展字段（规避 moddle 双端漂移）。
    key: 'dataProtect',
    label: '数据保护',
    fields: [
      {
        name: 'fields',
        label: '数据保护字段',
        type: 'text',
        placeholder: '表单字段名，多个用逗号分隔；这些字段在本节点强制隐藏且不可编辑（管理员豁免）',
      },
      {
        name: 'opinionProtect',
        label: '签字意见数据保护',
        type: 'switch',
      },
      {
        name: 'protectedOps',
        label: '受保护操作',
        type: 'multiSelect',
        options: MENUS_OPTIONS,
        placeholder: '仅这些操作的意见受保护；为空表示所有操作',
      },
    ],
  },
  {
    // 按hasNodePro / NodeFieldCheckBiz：节点级表单字段校验
    key: 'fieldCheck',
    label: '节点字段校验',
    fields: [
      {
        name: 'script',
        label: '校验规则',
        type: 'textarea',
        placeholder: '每行一条：字段:required / 字段:regex=^\\d+$ / 字段:min=1 / 字段:max=10',
      },
    ],
  },
  {
    // 按退回机制：isselectrejectnode（退回方式）/ rejectableNodes（白名单）/
    // isrejectremind（提醒已走过节点）/ ischangrejectnode（允许变更退回节点）
    key: 'reject',
    label: '退回设置',
    fields: [
      {
        name: 'type',
        label: '退回方式',
        type: 'radio',
        options: [
          { label: '直接退回（退默认/上一节点）', value: 1 },
          { label: '选择退回节点（弹窗选）', value: 2 },
        ],
      },
      {
        name: 'defaultNodeKey',
        label: '默认退回节点',
        type: 'nodeSelect',
        placeholder: '不填则退回上一节点',
      },
      {
        name: 'nodeKeys',
        label: '可退回节点白名单',
        type: 'nodeMultiSelect',
        placeholder: '不填=全部上游历史节点',
      },
      {
        // 「排除选择」（按节点退回设置）：打开后 nodeKeys 由「包含」语义切换为「排除」语义 ——
        // 即清单内节点被排除在可退回节点之外，其余上游历史节点均可退回。
        // 两种语义共用同一个 nodeKeys 字段，由本开关切换，避免新增第二个清单造成配置歧义。
        name: 'excludeMode',
        label: '排除选择（清单内节点不可退回）',
        type: 'switch',
      },
      { name: 'remind', label: '提醒已走过节点', type: 'switch' },
      { name: 'changeNode', label: '允许变更退回节点', type: 'switch' },
    ],
  },
  {
    // E9「公文节点设置」（仅公文流程显示）：节点级覆盖流程级「建文设置」。
    // 未配置的字段回落 wf_odoc_process_set（流程级），不写本分组即保持原行为。
    key: 'odoc',
    label: '公文节点设置（仅公文流程生效）',
    fields: [
      { name: 'isFinalize', label: '本节点为定稿取号点', type: 'switch' },
      { name: 'mustTaohong', label: '本节点强制套红', type: 'switch' },
      { name: 'taohongMouldId', label: '本节点套红模板ID', type: 'text', placeholder: '不填用流程级默认模板' },
      { name: 'isSignNode', label: '本节点发起用印', type: 'switch' },
      { name: 'sealRequired', label: '本节点必须电子签章', type: 'switch' },
      { name: 'sealConfig', label: '本节点用印位置/签署方(JSON)', type: 'textarea', placeholder: '留空用流程级用印配置' },
      {
        name: 'layoutFormat', label: '本节点转版式格式', type: 'select',
        options: [
          { value: 0, label: '不启用（用流程级）' },
          { value: 12, label: 'PDF' },
          { value: 13, label: 'OFD' },
        ],
      },
    ],
  },
];

/**
 * 「操作菜单」明细项（按节点操作菜单：可改显示名、启停、调顺序、指定默认操作）。
 * 存储形态：settings.operateMenu = { items: [...], default?: key, menus: string[] }
 * 其中 `menus` 由 items 派生（启用项按显示顺序），保留旧语义供引擎 / 角标 / 摘要复用。
 */
export interface OperateMenuItem {
  key: string;
  name: string;
  enabled: boolean;
}

/**
 * E9 第二套菜单「其他流程参与人」明细项。
 * 与第一套正交：独立存 settings.operateMenu.participantItems，不进 menus（避免污染办理人按钮）。
 */
export interface ParticipantMenuItem {
  key: string;
  name: string;
  /** 操作主体：0节点操作者 1抄送 2转发 3征询 4督办 5监控 6传阅 */
  operatorType: number;
  /** 反馈控制：0需反馈 1统一不需反馈 2操作者选择 */
  feedbackControl: number;
  /** 默认审批意见 */
  defaultSign?: string;
}

/**
 * 归一化操作菜单：兼容旧形态 { menus: string[] } 与明细形态 { items: [...] }。
 * 有 items 时以 items 的顺序/名称/启用为准，字典里新增的项补在后面（默认不启用）；
 * 只有旧 menus 时，启用项按 menus 顺序排前，其余按字典顺序。
 */
/**
 * 强制补回必填项（{@link REQUIRED_MENUS}：提交 / 保存）。
 *
 * <p>节点要能工作必须有「提交」（唯一写操作与推进入口）与「保存」（存草稿的固有能力）。
 * 存量数据里可能存在未勾这两项的配置（历史遗留 / 手工改 JSON），归一化时一律补回，
 * 保证任何节点都不会出现「没有提交按钮、流程卡死」。</p>
 */
const withRequiredMenus = (items: OperateMenuItem[]): OperateMenuItem[] =>
  items.map((i) => (REQUIRED_MENUS.includes(i.key) ? { ...i, enabled: true } : i));

export const normalizeOperateMenu = (val: any): OperateMenuItem[] => {
  const base: OperateMenuItem[] = MENUS_OPTIONS.map((o) => ({
    key: String(o.value),
    name: o.label,
    enabled: false,
  }));
  const stored: any[] = Array.isArray(val?.items) ? val.items : [];
  const legacy: string[] = Array.isArray(val?.menus) ? val.menus.map(String) : [];

  if (stored.length) {
    const byKey = new Map(base.map((b) => [b.key, b]));
    const out: OperateMenuItem[] = [];
    stored.forEach((it) => {
      const k = String(it?.key ?? '');
      const b = byKey.get(k);
      if (!b) return;
      // 展开 ...it 保留第二套/新增字段，避免保存→重开时被吃掉（兼容旧数据只取已知字段）
      out.push({
        ...it,
        key: k,
        name: String(it?.name ?? b.name ?? k),
        enabled: it?.enabled !== false,
      });
      byKey.delete(k);
    });
    byKey.forEach((b) => out.push(b));
    return withRequiredMenus(out);
  }

  // 未配置过（没有 items 也没有旧 menus）时：按 DEFAULT_MENUS 预勾选，
  // 让「新建节点」一进来就有 提交/转发/保存/退回，其余按需再勾。
  if (!legacy.length) {
    const picked = DEFAULT_MENUS.map(
      (k) => base.find((b) => b.key === k)!,
    ).filter(Boolean);
    const rest = base.filter((b) => !DEFAULT_MENUS.includes(b.key));
    return withRequiredMenus([...picked.map((b) => ({ ...b, enabled: true })), ...rest]);
  }

  base.forEach((b) => {
    b.enabled = legacy.includes(b.key);
  });
  const enabled = legacy
    .map((k) => base.find((b) => b.key === k))
    .filter((b): b is OperateMenuItem => !!b);
  const rest = base.filter((b) => !legacy.includes(b.key));
  return withRequiredMenus([...enabled, ...rest]);
};

/**
 * 归一化第二套菜单（其他流程参与人）：未配置返回空数组（=不限制，第二套不渲染）。
 * 按 operatorType 排序保持稳定；缺失字段补默认值。
 */
export const normalizeParticipantMenu = (val: any): ParticipantMenuItem[] => {
  const stored: any[] = Array.isArray(val?.participantItems) ? val.participantItems : [];
  return stored
    .filter((it) => !!it && !!it.key)
    .map((it) => ({
      key: String(it.key),
      name: String(it.name ?? PARTICIPANT_MENU_OPTIONS.find((o) => String(o.value) === String(it.key))?.label ?? it.key),
      operatorType: Number(it.operatorType ?? 0),
      feedbackControl: Number(it.feedbackControl ?? 0),
      defaultSign: it.defaultSign == null ? undefined : String(it.defaultSign),
    }))
    .sort((a, b) => a.operatorType - b.operatorType);
};

/** 由第二套明细按主体分组派生 menus map（供运行期下发） */
export const participantMenusFromItems = (items: ParticipantMenuItem[]): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  (items || []).forEach((i) => {
    const k = String(i.operatorType);
    (out[k] ||= []).push(i.key);
  });
  return out;
};

/** 第二套菜单显示名（列表摘要用） */
export const participantMenuLabels = (val: any): string[] =>
  normalizeParticipantMenu(val).map((m) => `${m.name}[${m.operatorType}]`);

/**
 * 新建节点的**默认操作菜单配置**（落 ext_json 用）。
 *
 * <p>「生成新流程时自动默认添加必填按钮」的落库入口：新建节点直接带上
 * {@link DEFAULT_MENUS}（提交/保存/退回/转发，其中提交与保存为 {@link REQUIRED_MENUS} 必填项），
 * 默认操作 = submit。这样新建流程<b>开箱即可发起与保存草稿</b>，不必先去「操作菜单」里手工勾一遍。</p>
 */
export const defaultOperateMenu = () => {
  const items = normalizeOperateMenu(null);
  return { items, default: 'submit', menus: menusFromItems(items), participantItems: [] };
};

/** 由明细派生旧字段 menus（启用项按显示顺序） */
export const menusFromItems = (items: OperateMenuItem[]): string[] =>
  (items || []).filter((i) => i.enabled).map((i) => i.key);

/**
 * 该节点是否**显式配置过**操作菜单。
 *
 * <p>必须与 {@link normalizeOperateMenu} 的 DEFAULT_MENUS 兜底区分开：
 * 后端 `WfNodeSettingsUtil.operateMenus()` 在未配置时返回默认四项（提交/保存/退回/转发），
 * normalizeOperateMenu 也把未配置节点预勾选成同一组。若把兜底结果当"已配置"显示，
 * 会误导用户以为已经显式保存过；点弹窗「保存」后才真正写回 BPMN 成为显式配置。</p>
 */
export const operateMenuConfigured = (val: any): boolean =>
  !!(val && ((Array.isArray(val.items) && val.items.length > 0)
    || (Array.isArray(val.menus) && val.menus.length > 0)));

/**
 * 已启用操作的显示名（列表摘要 / 表格单元格用）。
 *
 * <p>只反映**原始配置**，不走 DEFAULT_MENUS 兜底。未配置请配合 {@link operateMenuConfigured}
 * 显示"未配置（默认菜单）"，不要把前端新节点默认值误显示为存量节点的真实配置。</p>
 */
export const operateMenuLabels = (val: any): string[] => {
  if (!operateMenuConfigured(val)) {
    return [];
  }
  const stored: any[] = Array.isArray(val.items) ? val.items : [];
  const legacy: string[] = Array.isArray(val.menus) ? val.menus.map(String) : [];
  const byKey = new Map(MENUS_OPTIONS.map((o) => [String(o.value), o.label] as const));
  if (stored.length) {
    return stored
      .filter((i) => i?.enabled !== false)
      .map((i) => String(i?.name || byKey.get(String(i?.key)) || i?.key || ''))
      .filter(Boolean);
  }
  return legacy.map((k) => byKey.get(k) || k);
};

/**
 * 「节点前/后附加操作」的单条明细（按附加操作列表的一行：
 * 名称 + 操作类型 + 目标 + 内容 + 自定义脚本 + 执行失败时 + 备注）。
 */
export interface ExtraOperateItem {
  /** 稳定标识（列表 rowKey / 排序用） */
  key: string;
  /** 操作名称（既有规范 列表首列「节点前附加操作」显示的名称；留空则按类型/字段派生） */
  name?: string;
  type: string;
  target?: string;
  payload?: string;
  script?: string;
  failMode?: string;
  remark?: string;
  /** 未启用则不参与执行（缺省视为启用） */
  enabled?: boolean;
  /** 按「退回时触发」列：勾选后，退回场景也会执行该条（缺省 false = 仅正常提交时执行） */
  triggerOnReject?: boolean;
}

/**
 * 节点前/后附加操作配置（按：**一个节点可挂多条附加操作，按顺序执行**）。
 *
 * 存储形态：settings[preOperate|postOperate] = { items, script, scriptOnReject }
 * 其中 script / scriptOnReject 是 items 的**派生字段**（启用项按序映射为多行命令），
 * 保留旧语义，使后端 WfNodeSettingsUtil / NodeActionExecutor 的读取路径保持简单。
 */
export interface ExtraOperateConfig {
  items: ExtraOperateItem[];
  /** 派生：正常提交时执行的多行命令（全部启用项，含勾选「退回时触发」的） */
  script?: string;
  /** 派生：退回时执行的多行命令（**仅**勾选「退回时触发」的启用项） */
  scriptOnReject?: string;
}

/** 归一化单条明细（兼容旧形态缺字段） */
const normalizeExtraItem = (v: any, idx: number): ExtraOperateItem => {
  const src = v || {};
  const script = typeof src.script === 'string' ? src.script : '';
  const type = typeof src.type === 'string' && src.type ? src.type : script ? 'script' : 'none';
  return {
    key: typeof src.key === 'string' && src.key ? src.key : `op_${idx}`,
    name: src.name ?? '',
    type,
    target: src.target ?? '',
    payload: src.payload ?? '',
    script,
    failMode: src.failMode ?? 'continue',
    remark: src.remark ?? '',
    enabled: src.enabled !== false,
    triggerOnReject: src.triggerOnReject === true,
  };
};

/** 单条是否已配置（决定是否保留 / 是否显示摘要） */
export const isExtraItemConfigured = (it: ExtraOperateItem): boolean => {
  if (it.type && it.type !== 'none') return true;
  return !!(it.target || it.payload || it.script);
};

/**
 * 归一化附加操作，兼容三种历史形态：
 * ① { items: [...] }（新，多条）② 单条对象 { type, target, ... } ③ 旧版 { script }。
 */
export const normalizeExtraOperate = (val: any): ExtraOperateConfig => {
  const v = val || {};
  const single = normalizeExtraItem(v, 0);
  const raw: any[] = Array.isArray(v.items) ? v.items : isExtraItemConfigured(single) ? [v] : [];
  const items = raw.map((it, i) => normalizeExtraItem(it, i)).filter(isExtraItemConfigured);
  return { items };
};

/**
 * 单条明细 → 可被后端 {@code WfActionExecutor} 执行的一条命令
 * （按前缀分派：http(s):// / sql: / dml: / field: / set:）。
 */
export const extraOperateCommand = (it: ExtraOperateItem): string => {
  const t = String(it.type || '');
  if (t === 'fieldAssign') return it.target ? `field:${it.target}=${it.payload ?? ''}` : '';
  if (t === 'updateTable') return it.payload ? `dml:${it.payload}` : '';
  // 自定义接口动作：target 存「接口动作标识」，执行时由后端反射调用注册的 Java 动作类
  if (t === 'customAction') return it.target ? `action:${it.target}` : '';
  // 发送消息：target=接收人（用户ID或${operator}等表达式），payload=消息内容
  if (t === 'sendMsg') return `message:${it.target || ''}|${it.payload || ''}`;
  if (t === 'callApi') return (it.target || '').trim();
  return (it.script || '').trim();
};

/** 操作类型字典名 */
const extraTypeLabel = (t: string): string =>
  EXTRA_OPERATE_TYPES.find((o) => String(o.value) === t)?.label ?? (t && t !== 'none' ? t : '');

/** 既有规范 列表「节点前/后附加操作」列显示的名称：优先自定义名称，其次按类型派生（字段赋值显示「字段 = 值」） */
export const extraOperateLabel = (it: ExtraOperateItem): string => {
  const name = (it.name || '').trim();
  if (name) return name;
  if (it.type === 'fieldAssign') return `${it.target || '字段'} = ${it.payload || ''}`.trim();
  if (it.type === 'callApi') return it.target || extraTypeLabel(it.type);
  // 自定义接口动作：target 为接口动作标识
  if (it.type === 'customAction') return it.target || '自定义接口动作';
  return extraTypeLabel(it.type) || (it.script ? '自定义脚本' : '');
};

/** 由明细派生多行命令；onlyReject=true 时只取勾选「退回时触发」的启用项 */
const pickCommands = (items: ExtraOperateItem[], onlyReject: boolean): string =>
  (items || [])
    .filter((i) => i.enabled !== false && (!onlyReject || i.triggerOnReject === true))
    .map(extraOperateCommand)
    .filter((s) => !!s)
    .join('\n');

/** 正常提交时执行的多行 script（全部启用项，含勾选「退回时触发」的） */
export const extraOperateScript = (items: ExtraOperateItem[]): string => pickCommands(items, false);

/** 退回时执行的多行 script（仅勾选「退回时触发」的启用项） */
export const extraOperateRejectScript = (items: ExtraOperateItem[]): string => pickCommands(items, true);

/** 组装最终落库结构：items + 派生 script / scriptOnReject */
export const buildExtraOperateConfig = (items: ExtraOperateItem[]): ExtraOperateConfig => {
  const cleaned = (items || []).map((i) => ({
    ...i,
    enabled: i.enabled !== false,
    triggerOnReject: i.triggerOnReject === true,
  }));
  return {
    items: cleaned,
    script: extraOperateScript(cleaned),
    scriptOnReject: extraOperateRejectScript(cleaned),
  };
};

/** 附加操作是否已配置（用于画布角标 / 列表绿勾） */
export const isExtraOperateConfigured = (val: any): boolean =>
  normalizeExtraOperate(val).items.length > 0;

/** 附加操作条数 */
export const extraOperateCount = (val: any): number => normalizeExtraOperate(val).items.length;

/** 附加操作一句话摘要（表格单元格展示）：字段赋值显示「字段 = 值」，其余按类型；多条显示「XXX 等 N 项」 */
export const extraOperateSummary = (val: any): string => {
  const { items } = normalizeExtraOperate(val);
  if (!items.length) return '';
  const brief = (it: ExtraOperateItem): string => {
    const name = (it.name || '').trim();
    const desc = (it.payload || it.script || it.target || '').trim().replace(/\s+/g, ' ');
    if (name) return name;
    if (it.type === 'fieldAssign') return `${it.target || '字段'} = ${it.payload || ''}`.trim();
    const typeLabel = extraTypeLabel(it.type) || (it.script ? '脚本' : '');
    if (!typeLabel) return desc.slice(0, 12);
    if (!desc) return typeLabel;
    return `${typeLabel}：${desc.length > 12 ? `${desc.slice(0, 12)}…` : desc}`;
  };
  if (items.length === 1) return brief(items[0]);
  return `${brief(items[0])} 等 ${items.length} 项`;
};

/** 解析节点 extJson（坏数据兜底为空对象） */
export const parseExt = (node?: WfProcessNode | null): Record<string, any> => {
  try {
    return node?.extJson ? JSON.parse(node.extJson) : {};
  } catch {
    return {};
  }
};

/** 读取某节点的 settings 对象 */
export const nodeSettings = (node?: WfProcessNode | null): Record<string, any> =>
  parseExt(node).settings || {};

/**
 * 基于节点 extJson 改 settings 后重建 extJson 字符串。
 * 兼容旧的顶层 timeoutHours / remind / sign 字段（引擎侧仍在读）。
 */
export const buildExtJson = (
  node: WfProcessNode,
  mutate: (settings: Record<string, any>) => void,
): string => {
  const ext = parseExt(node);
  const settings = { ...(ext.settings || {}) };
  mutate(settings);
  return JSON.stringify({
    timeoutHours: settings?.timeout?.hours || 0,
    remind: settings?.timeout?.remind ? 1 : 0,
    sign: ext.sign ? 1 : 0,
    settings: settings || {},
  });
};

/** 该设置项是否已配置（列表里打勾用） */
export const isSettingConfigured = (def: SettingDef, val: any): boolean => {
  if (val == null) return false;
  return def.fields.some((f) => {
    const fv = val[f.name];
    if (f.type === 'switch') return fv === true || fv === 1 || fv === '1';
    if (Array.isArray(fv)) return fv.length > 0;
    return fv !== '' && fv != null && fv !== 0;
  });
};

/** 已配置条数：附加操作/菜单/字段数组按数组长度，其余按 1 项计。 */
export const settingConfiguredCount = (def: SettingDef, val: any): number => {
  if (def.key === 'preOperate' || def.key === 'postOperate') {
    return extraOperateCount(val);
  }
  if (!isSettingConfigured(def, val)) return 0;
  const first = def.fields[0]?.name;
  const fv = first ? val?.[first] : undefined;
  return Array.isArray(fv) ? fv.length : 1;
};

/** 设置项的一句话摘要（列表单元格展示） */
export const settingSummary = (def: SettingDef, val: any): string => {
  if (val == null) return '';
  const parts: string[] = [];
  def.fields.forEach((f) => {
    const fv = val[f.name];
    if (fv == null || fv === '' || fv === false) return;
    if (Array.isArray(fv) && !fv.length) return;
    if (f.type === 'switch') {
      if (fv === true || fv === 1 || fv === '1') parts.push(f.label);
      return;
    }
    // 数组但无静态选项（如 nodeMultiSelect，选项来自节点列表）：直接拼原始值
    if (Array.isArray(fv) && !f.options) {
      parts.push(fv.join('/'));
      return;
    }
    if (f.options) {
      if (Array.isArray(fv)) {
        parts.push(fv.map((x) => f.options?.find((o) => o.value === x)?.label ?? String(x)).join('/'));
      } else {
        parts.push(f.options.find((o) => o.value === fv)?.label ?? String(fv));
      }
      return;
    }
    const s = String(fv);
    parts.push(s.length > 10 ? `${s.slice(0, 10)}…` : s);
  });
  return parts.join('，');
};

/**
 * 画布节点角标：返回该节点**已配置**、需要在画布上可视提醒的设置项短标签。
 * 按checkIsChangCellIcon（配置项在画布节点上以图标/角标回写）。
 */
export const configuredBadges = (node?: WfProcessNode | null): string[] => {
  const s = nodeSettings(node);
  const out: string[] = [];
  if (s.formContent?.mode) out.push('表单内容');
  SETTING_DEFS.forEach((def) => {
    // 结束节点上多数设置不生效，不把它们算进角标，避免误导
    if (String(node?.nodeType) === '3' && def.key !== 'titleDisplay') return;
    const count = settingConfiguredCount(def, s[def.key]);
    if (count > 0) out.push(count > 1 ? `${def.label}×${count}` : def.label);
  });
  return out;
};
