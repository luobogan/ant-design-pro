import type { FormField, ProcessSettingGroup } from '@/services/workflow';

/**
 * 流程级设置字段描述。
 *
 * <p>这里只描述「控件与分组」，与后端 WfProcessSettings 的 JSON 键一一对应；
 * 公共渲染交给 SettingForm / SchemaForm，各功能差异只体现在字段描述和少量
 * 数据转换上。</p>
 */

const sw = (key: string, label: string, tip?: string, defaultValue = false): FormField => ({
  key,
  label,
  control: 'switch',
  defaultValue,
  tip,
});

const txt = (key: string, label: string, opts: Partial<FormField> = {}): FormField => ({
  key,
  label,
  control: 'input',
  ...opts,
});

const num = (key: string, label: string, options: Array<{ value: any; label: string }>): FormField => ({
  key,
  label,
  control: 'select',
  options,
});

const multi = (key: string, label: string, dataSource: string): FormField => ({
  key,
  label,
  control: 'select',
  dataSource,
  detailtype: 2,
  placeholder: `请选择${label}`,
});

const json = (key: string, label: string, tip?: string): FormField => ({
  key,
  label,
  control: 'textarea',
  rows: 4,
  placeholder: '请输入 JSON 对象，留空表示不配置',
  tip,
});

const yesNo = [
  { value: 1, label: '是' },
  { value: 0, label: '否' },
];

export const FUNCTION_SETTINGS_FIELDS: FormField[] = [
  sw('defaultName', '使用默认标题'),
  num('titleSet', '标题设置', [
    { value: 0, label: '默认格式' },
    { value: 1, label: '标题字段' },
    { value: 2, label: '自定义标题' },
  ]),
  txt('titleField', '标题字段', { visibleWhen: { key: 'titleSet', equals: 1 }, placeholder: '多个字段用逗号分隔' }),
  txt('titlecustemp', '自定义标题模板', { visibleWhen: { key: 'titleSet', equals: 2 } }),
  sw('enableWaterMark', '启用水印'),
  num('waterMarkType', '水印类型', [
    { value: 0, label: '系统默认水印' },
    { value: 1, label: '自定义水印' },
  ]),
  num('applicationRange', '水印应用范围', [
    { value: 0, label: '查看' },
    { value: 1, label: '打印' },
    { value: 2, label: '查看和打印' },
  ]),
  sw('isMgms', '开启手机功能'),
  sw('isCust', '允许客户门户使用本流程'),
  sw('multiSubmit', '允许批量提交'),
  num('submitType', '批量提交启用节点范围', [
    { value: 0, label: '全部' },
    { value: 1, label: '指定节点' },
    { value: 2, label: '排除节点' },
  ]),
  multi('submitNodes', '批量提交节点', 'nodes'),
  sw('isShared', '允许流程共享'),
  sw('isForwardRights', '允许转发人设置接收人权限'),
  sw('prohibitBatchForward', '禁止批量转发'),
  sw('isModifyLog', '记录表单修改日志'),
  sw('isShowModifyLog', '流程参与人可查看表单日志'),
  sw('docRightByOperator', '跟随文档关联人赋权'),
  sw('docRightByHrmResource', '按人力资源条件字段赋权'),
  num('hrmConditionShowSet', '人力资源条件显示设置', [
    { value: 0, label: '正常显示' },
    { value: 1, label: '不显示安全级别' },
    { value: 2, label: '不显示详细信息' },
  ]),
  txt('newDocPath', '限制文档字段新建目录'),
  sw('isImportDetailSwitch', 'Excel 导入明细'),
  num('isImportDetail', '导入明细类型', [
    { value: 1, label: '明细导入' },
    { value: 2, label: '主表导入' },
  ]),
  sw('isImportWf', '新建流程可导入流程内容'),
  sw('importReadOnlyField', '允许导入数据到只读字段'),
  multi('fieldNotImport', '无需导入字段', 'fields'),
  multi('noSynFields', '不需同步字段', 'fields'),
  sw('specialApproval', '流程特批件'),
  txt('sapSource', 'SAP 数据源'),
  sw('showDelButtonByReject', '退回到创建节点可删除流程'),
  sw('isAutoApprove', '流程自动处理'),
  num('autoApproveScope', '自动处理范围', [
    { value: 1, label: '创建、批准或提交过的流程' },
    { value: 2, label: '指定节点' },
  ]),
  sw('isAutoCommit', '后续只读节点自动'),
  num('autoCommitAction', '自动提交范围', [
    { value: 1, label: '批准或提交' },
    { value: 2, label: '所有节点' },
  ]),
  sw('autoFlowRequestlogTrail', '自动处理时在签字意见留痕'),
  sw('isAutoRemark', '自动填写用户最后一次手动操作的意见'),
  sw('isOnlyOneAutoApprove', '仅当后续节点操作者为本人一人时自动处理'),
  sw('isOpenCommunication', '启用相关交流'),
  sw('isShowSignCommunicate', '交流内容显示在流转意见中'),
  sw('isExpendCommunicate', '默认展开交流'),
  sw('isEMailApprove', '启用邮件审批'),
  txt('approveSetting', '邮件审批设置', { control: 'textarea', rows: 3 }),
  num('emailNodeScope', '邮件审批范围', [
    { value: 0, label: '全部节点' },
    { value: 1, label: '指定节点' },
  ]),
  txt('emailNodeSetting', '邮件审批节点设置', { control: 'textarea', rows: 3 }),
];

export const REMIND_SETTINGS_FIELDS: FormField[] = [
  sw('workflowRemind', '启用流程提醒', undefined, true),
  num('defaultRemindType', '默认提醒方式', [
    { value: 0, label: '系统消息' },
    { value: 1, label: '短信' },
    { value: 2, label: '邮件' },
  ]),
  num('alterRemindNodesType', '提醒范围', [
    { value: 0, label: '全部节点' },
    { value: 1, label: '指定节点' },
  ]),
  sw('needSubmitConfirm', '提交流程需要确认'),
  txt('afterSubmitContent', '提交流程后显示内容', { control: 'textarea', rows: 3 }),
  sw('isShowChart', '显示流程图地址'),
  txt('showChartUrl', '流程图 PC 地址'),
  txt('mobileUrl', '流程图移动端地址'),
  sw('stopInChart', '归档节点不提醒'),
  txt('errorRemind', '流转错误提醒人'),
  txt('defaultRemindUser', '默认提醒人'),
  txt('errorRemindUser', '错误提醒人'),
];

export const ANNEX_SETTINGS_FIELDS: FormField[] = [
  sw('uploadEnabled', '允许附件上传', undefined, true),
  sw('onlyCreatorDelete', '创建节点才能删除附件'),
  sw('deleteWithInstance', '删除流程同时删除附件'),
  sw('prohibitBatchDownload', '禁止附件批量下载'),
];

export const OPINION_SETTINGS_FIELDS: FormField[] = [
  num('displayOrder', '意见显示顺序', [
    { value: 'desc', label: '倒序显示' },
    { value: 'asc', label: '正序显示' },
  ]),
  num('opinionSource', '意见来源', [
    { value: 'all', label: '全部' },
    { value: 'approve', label: '仅审批意见' },
  ]),
  sw('blockRelatedRequestOpinion', '禁止查看相关流程意见'),
  sw('allowSharedOpinion', '允许查看分享流程的意见'),
  sw('allowDocLink', '允许签字意见关联文档'),
  sw('allowRequestLink', '允许签字意见关联流程'),
  sw('allowUpload', '允许签字意见上传附件'),
  txt('uploadDir', '附件上传目录'),
  num('insertPosition', '签字意见插入位置', [
    { value: 'before', label: '表单前' },
    { value: 'after', label: '表单后' },
  ]),
];

export const CUSTOM_PAGE_SETTINGS_FIELDS: FormField[] = [
  sw('enabled', '是否启用'),
  txt('pagePath', '自定义页面地址', { placeholder: '/testpage/xxx.js' }),
  num('resourceType', '资源类型', [
    { value: 'js', label: 'JS' },
    { value: 'css', label: 'CSS' },
    { value: 'jsp', label: 'JSP' },
  ]),
  txt('remark', '说明', { control: 'textarea', rows: 3 }),
];

export const ADVANCED_SETTINGS_FIELDS: FormField[] = [
  json('specialOperates', '特殊附加操作设置', 'JSON 对象：节点前/节点后/删除流程等附加操作'),
  json('plan', '流程计划', 'JSON 对象：计划节点与触发规则'),
  json('number', '流程编号', 'JSON 对象：复用 odoc 编号规则配置'),
  json('createDoc', '流程创建文档', 'JSON 对象：建文设置'),
  json('subflow', '子流程', '仅存档兼容，运行期不读取；实际生效配置在「节点信息 → 子流程设置」'),
  json('displayLinkage', '显示属性联动', 'JSON 对象'),
  json('fieldLinkage', '字段联动', 'JSON 对象'),
  json('fieldGroup', '字段分组', 'JSON 对象：分组键与字段清单'),
  json('fieldShowName', '字段显示名', 'JSON 对象：字段名 → 显示名'),
  json('rowFieldRule', '行字段规则', 'JSON 对象'),
  json('columnFieldRule', '列字段规则', 'JSON 对象'),
  json('saveAsDoc', '流程存为文档', 'JSON 对象'),
  json('toSchedule', '流程转日程', 'JSON 对象'),
  json('browseData', '浏览数据定义', 'JSON 对象'),
  json('customReport', '自定义报表', 'JSON 对象'),
  json('toData', '流程转数据', 'JSON 对象'),
  json('onlineSign', '在线签批', 'JSON 对象：复用 odoc 签批/签章配置'),
  json('encryptShare', '加密分享', 'JSON 对象'),
  // 注：督办设置（superviseSet）已改为结构化编辑器，落 wf_supervise_config，
  //     不再走 advanced_settings 的 JSON 文本，避免两套事实源。
  json('nodeSet', '节点信息', 'JSON 对象：既有规范 nodeSet'),
  json('addInOperate', '节点前后附加操作', 'JSON 对象：既有规范 addInOperate'),
  json('selectNextflow', '指定流转', 'JSON 对象：既有规范 selectNextflow'),
  json('group', '节点操作者批次', 'JSON 对象：既有规范 group'),
  json('operatorSet', '操作组设置', 'JSON 对象：既有规范 operatorSet'),
  json('formLog', '表单日志', 'JSON 对象：既有规范 formLog'),
  json('nodeMore', '节点更多设置', 'JSON 对象：既有规范 nodeMore'),
  json('formContent', '表单内容', 'JSON 对象：既有规范 formContent'),
  json('newShowTemplate', '新显示模板', 'JSON 对象：既有规范 newShowTemplate'),
  json('linkAgeViewAttr', '显示属性联动', 'JSON 对象：既有规范 linkAgeViewAttr'),
  json('workflowPlan', '流程计划', 'JSON 对象：既有规范 WorkflowPlan'),
  json('workflowToMode', '流程转数据', 'JSON 对象：既有规范 workflowToMode'),
  json('workflowToDoc', '流程转文档', 'JSON 对象：既有规范 workflowToDoc'),
  json('functionManager', '功能管理', 'JSON 对象：既有规范 functionManager'),
  json('numberSet', '流程编号', 'JSON 对象：既有规范 numberSet'),
  json('browserData', '浏览数据定义', 'JSON 对象：既有规范 browserData'),
  json('extras', '扩展配置', 'JSON 对象'),
];

/** 表单管理二级页签：复用 advanced 分组中的表单结构配置，避免再建一套列。 */
export const FORM_MANAGE_SETTINGS_FIELDS: FormField[] = ADVANCED_SETTINGS_FIELDS.filter((f) =>
  ['fieldGroup', 'fieldShowName', 'rowFieldRule', 'columnFieldRule'].includes(f.key),
);

/** 高级设置页签定义：每个页签直接渲染业务字段，不再让用户手写 JSON。 */
export interface AdvancedTabDef {
  key: string;
  label: string;
  fields: FormField[];
}

const numberInput = (key: string, label: string, min = 0, max = 999999): FormField =>
  txt(key, label, { control: 'number', min, max });

export const ADVANCED_TAB_GROUPS: AdvancedTabDef[] = [
  {
    key: 'functionManager',
    label: '功能管理',
    fields: [
      txt('nodeOperationMatrix', '节点操作矩阵', { control: 'textarea', rows: 4, placeholder: '节点Key=查看前收回,查看后收回,强制归档；每行一个节点' }),
      sw('recallBeforeViewEnabled', '查看前收回'),
      sw('recallAfterViewEnabled', '查看后收回'),
      sw('forceArchiveEnabled', '强制归档'),
      txt('forceRecallOperate', '强制收回附加操作', { control: 'textarea', rows: 3 }),
      txt('deleteOperate', '流程删除附加操作', { control: 'textarea', rows: 3 }),
    ],
  },
  {
    key: 'workflowPlan',
    label: '流程计划',
    fields: [
      sw('planEnabled', '启用流程计划'),
      num('planFrequency', '计划频率', [
        { value: 'daily', label: '每天' },
        { value: 'weekly', label: '每周' },
        { value: 'monthly', label: '每月' },
        { value: 'quarterly', label: '每季度' },
        { value: 'yearly', label: '每年' },
      ]),
      num('planWeekday', '每周星期', [
        { value: '1', label: '周一' }, { value: '2', label: '周二' }, { value: '3', label: '周三' },
        { value: '4', label: '周四' }, { value: '5', label: '周五' }, { value: '6', label: '周六' },
        { value: '0', label: '周日' },
      ]),
      num('planDayMode', '日期类型', [
        { value: 'positive', label: '正数日' },
        { value: 'countdown', label: '倒数日' },
      ]),
      numberInput('planDay', '第 N 天', 1, 31),
      txt('planTime', '触发时间', { placeholder: 'HH:mm' }),
      sw('planWorkdayOnly', '仅工作日触发'),
      sw('planMessageRemind', '消息提醒'),
      sw('planMailRemind', '邮件提醒'),
    ],
  },
  {
    key: 'numberSet',
    label: '流程编号',
    fields: [
      { key: 'numberSetConfig', label: '流程编号配置', control: 'custom' },
    ],
  },
  {
    key: 'superviseSet',
    label: '督办设置',
    fields: [
      // 督办设置为结构化编辑器（SuperviseSetSettings），不走通用表单：
      // 「添加督办者设置」按类型/对象/范围/条件逐行配置，落 wf_supervise_config。
      { key: 'superviseSetConfig', label: '督办者设置', control: 'custom' },
    ],
  },
  {
    key: 'createDoc',
    label: '流程创建文档',
    fields: [
      sw('createDocEnabled', '流程发起时创建文档'),
      txt('createDocMould', '文档模板', { placeholder: '模板 ID 或 Key' }),
      txt('createDocDir', '目标目录', { placeholder: '目录 ID 或路径' }),
      txt('createDocOwner', '文档所有者', { placeholder: '人员/部门 ID' }),
      txt('createDocAttachment', '文档附件', { placeholder: '附件字段或文档 ID' }),
      txt('createDocFieldMap', '字段映射', { control: 'textarea', rows: 3, placeholder: '流程字段=文档属性字段，每行一条' }),
      txt('createDocBySubcompany', '按分部设置文档属性', { control: 'textarea', rows: 3 }),
    ],
  },
  {
    key: 'subflow',
    label: '子流程（仅存档，实际配置在节点信息的子流程设置）',
    fields: [
      sw('subflowEnabled', '启用子流程', '仅存档兼容，运行期不读取；请到「节点信息 → 子流程设置」配置触发/字段映射/数据汇总'),
      num('subflowTriggerMode', '触发模式', [
        { value: 'same', label: '触发相同流程' },
        { value: 'different', label: '触发不同流程' },
      ]),
      txt('subflowEntries', '触发设置列表', { control: 'textarea', rows: 4, placeholder: '触发节点/子流程/条件，每行一条' }),
      txt('subflowTriggerNode', '触发节点'),
      txt('subflowTriggerCondition', '子流程触发条件', { control: 'textarea', rows: 3 }),
      txt('subflowDefKey', '子流程定义 Key'),
      sw('subflowPerHr', '每人力资源创建单独子流程'),
      txt('subflowMultiHrField', '多人力资源字段'),
      txt('subflowUnitField', '收发文单位字段'),
      txt('subflowFieldMap', '字段映射', { control: 'textarea', rows: 3 }),
      txt('subflowDataImport', '子流程数据导入', { control: 'textarea', rows: 3 }),
      txt('subflowCreator', '子流程创建人'),
      txt('subflowOpinionView', '主子流程意见查看设置'),
      txt('subflowDetailSettings', '不同子流程详细设置', { control: 'textarea', rows: 3 }),
      txt('subflowRuleRelation', '规则间关系'),
      sw('subflowWaitAll', '全部子流程归档后继续'),
    ],
  },
  {
    key: 'displayLinkage',
    label: '显示属性联动',
    fields: [
      sw('displayLinkageEnabled', '启用显示属性联动'),
      txt('displayLinkageEntries', '显示属性列表', { control: 'textarea', rows: 4, placeholder: '条件/目标字段/目标属性，每行一条' }),
      txt('displaySourceField', '来源字段'),
      num('displayLinkageRule', '条件关系', [
        { value: 'belong', label: '属于' },
        { value: 'notBelong', label: '不属于' },
        { value: 'include', label: '包含' },
        { value: 'notInclude', label: '不包含' },
        { value: 'checked', label: '选中' },
        { value: 'notChecked', label: '不选中' },
      ]),
      multi('displayTargetFields', '目标字段', 'fields'),
      txt('displayTargetAttrs', '目标显示属性', { placeholder: '隐藏/只读/必填，多个用逗号分隔' }),
    ],
  },
  {
    key: 'fieldLinkage',
    label: '字段联动',
    fields: [
      sw('fieldLinkageEnabled', '启用字段联动'),
      txt('fieldLinkageEntries', '字段联动列表', { control: 'textarea', rows: 4, placeholder: '触发/条件/赋值，每行一条' }),
      txt('fieldLinkageCondition', '条件设置', { control: 'textarea', rows: 3 }),
      txt('fieldLinkageAssign', '赋值设置', { control: 'textarea', rows: 3 }),
      num('fieldLinkageTrigger', '触发设置', [
        { value: 'onLoad', label: '表单加载' },
        { value: 'onChange', label: '字段变化' },
      ]),
      num('fieldLinkageDataSource', '数据源', [
        { value: 'system', label: '系统数据源' },
        { value: 'custom', label: '自定义数据源' },
      ]),
      txt('fieldLinkageTable', '引用数据库表'),
      txt('fieldLinkageAlias', '表别名'),
      txt('fieldLinkageJoin', '表间关联关系', { placeholder: '如 a.locationid=b.id' }),
    ],
  },
  {
    key: 'saveAsDoc',
    label: '流程存为文档',
    fields: [
      sw('saveAsDocEnabled', '允许存为文档'),
      txt('saveAsDocFieldMap', '文档属性/流程字段映射', { control: 'textarea', rows: 4, placeholder: '文档属性字段=流程字段，每行一条' }),
      txt('saveAsDocPath', '文档存放路径'),
      txt('saveAsDocOwner', '文档所有者'),
      txt('saveAsDocAttachment', '文档附件'),
      txt('saveAsDocActionNode', '动作执行节点', { placeholder: '节点 Key，多个用逗号分隔' }),
      txt('saveAsDocActionLink', '动作执行出口', { placeholder: '出口 ID，多个用逗号分隔' }),
      txt('saveAsDocBySubcompany', '按分部设置文档属性', { control: 'textarea', rows: 3 }),
    ],
  },
  {
    key: 'toSchedule',
    label: '流程转日程',
    fields: [
      sw('toScheduleEnabled', '启用转日程'),
      txt('toScheduleEntries', '转化列表', { control: 'textarea', rows: 4, placeholder: '规则名称/触发节点/启用状态，每行一条' }),
      txt('toScheduleFieldMap', '流程字段到日程字段映射', { control: 'textarea', rows: 4, placeholder: '流程字段=日程字段，每行一条' }),
      txt('scheduleTitleField', '日程标题字段'),
      txt('scheduleStartTimeField', '开始时间字段'),
      txt('scheduleEndTimeField', '结束时间字段'),
      txt('scheduleAttendees', '参与人字段'),
    ],
  },
  {
    key: 'browseData',
    label: '浏览数据定义',
    fields: [
      sw('browseDataEnabled', '启用浏览数据'),
      txt('browseDataEntries', '浏览数据主表', { control: 'textarea', rows: 4, placeholder: '数据集Key/名称/范围，每行一条' }),
      txt('browseDataOptions', '选项设置', { control: 'textarea', rows: 3 }),
      txt('browseDataOptionName', '选项名称'),
      txt('browseDataDefault', '默认值'),
      txt('browseDataFixedValue', '固定值'),
      txt('browseDataField', '模块表单字段/展示字段'),
      num('browseDataDatePreset', '日期预设', [
        { value: 'all', label: '全部' }, { value: 'yesterday', label: '昨天' }, { value: 'today', label: '今天' },
        { value: 'tomorrow', label: '明天' }, { value: 'lastWeek', label: '上周' }, { value: 'thisWeek', label: '本周' },
        { value: 'nextWeek', label: '下周' }, { value: 'thisMonth', label: '本月' }, { value: 'thisQuarter', label: '本季' },
        { value: 'thisYear', label: '本年' }, { value: 'lastMonth', label: '上个月' },
        { value: 'lastYear', label: '上一年' }, { value: 'range', label: '指定日期范围' },
      ]),
      txt('browseDataScope', '数据范围设置', { control: 'textarea', rows: 3 }),
      txt('browseDataRootKey', '根节点主键值'),
      txt('browseDataRole', '查看角色'),
      txt('browseDataAdvancedSearch', '高级搜索条件', { control: 'textarea', rows: 3 }),
      txt('browseDataShowTab', '显示 Tab 设置', { control: 'textarea', rows: 3 }),
    ],
  },
  {
    key: 'customReport',
    label: '自定义报表',
    fields: [
      sw('customReportEnabled', '启用自定义报表'),
      txt('customReportEntries', '报表列表', { control: 'textarea', rows: 4, placeholder: '报表Key/名称/描述，每行一条' }),
      txt('customReportOrg', '组织结构筛选'),
      txt('customReportName', '报表名称', { placeholder: '不能包含单引号和双引号' }),
      txt('customReportDesc', '报表描述'),
      txt('customReportForm', '对应表单'),
      txt('customReportPath', '相关路径'),
      txt('customReportShare', '共享列表', { control: 'textarea', rows: 3 }),
      txt('customReportDisplayColumns', '显示列设置', { control: 'textarea', rows: 3 }),
      txt('customReportQueryFields', '默认查询条件字段', { control: 'textarea', rows: 3 }),
      txt('customReportSort', '数据排序', { control: 'textarea', rows: 3 }),
      txt('customReportTotal', '数据合计', { control: 'textarea', rows: 3 }),
      txt('customReportSecurity', '安全级别设置', { control: 'textarea', rows: 3 }),
    ],
  },
  {
    key: 'toData',
    label: '流程转数据',
    fields: [
      sw('toDataEnabled', '启用流程转数据'),
      txt('toDataTargetForm', '目标表单/模块'),
      txt('toDataTrigger', '触发节点'),
      num('toDataMode', '写入模式', [
        { value: 'insert', label: '新增' },
        { value: 'upsert', label: '新增或更新' },
        { value: 'update', label: '更新' },
      ]),
      txt('toDataFieldMap', '字段映射', { control: 'textarea', rows: 3 }),
    ],
  },
  {
    key: 'onlineSign',
    label: '在线签批',
    fields: [
      sw('onlineSignEnabled', '启用在线签批'),
      num('onlineSignProvider', '签批方式', [
        { value: 'local', label: '本地签批' },
        { value: 'esign', label: '电子签章' },
      ]),
      txt('onlineSignField', '签批字段'),
      txt('onlineSignSealKey', '签章 Key'),
      txt('onlineSignCallback', '回调地址', { placeholder: '签批完成后回调' }),
      sw('onlineSignBeforeAdvance', '签批完成后再流转'),
    ],
  },
];

export const SETTING_SCHEMAS: Record<ProcessSettingGroup, FormField[]> = {
  function: FUNCTION_SETTINGS_FIELDS,
  remind: REMIND_SETTINGS_FIELDS,
  annex: ANNEX_SETTINGS_FIELDS,
  opinion: OPINION_SETTINGS_FIELDS,
  customPage: CUSTOM_PAGE_SETTINGS_FIELDS,
  advanced: ADVANCED_SETTINGS_FIELDS,
};

export const GROUP_LABELS: Record<ProcessSettingGroup, string> = {
  function: '功能设置',
  remind: '提醒设置',
  annex: '附件设置',
  opinion: '签字意见',
  customPage: '自定义页面',
  advanced: '高级设置',
};

export const BOOLEAN_QUERY_OPTIONS = yesNo;
