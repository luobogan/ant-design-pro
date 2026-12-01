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
  sw('forceRecallEnabled', '允许强制收回'),
  sw('forceInterveneEnabled', '允许流程干预'),
  json('specialOperates', '特殊附加操作设置', 'JSON 对象：节点前/节点后/删除流程等附加操作'),
  json('plan', '流程计划', 'JSON 对象：计划节点与触发规则'),
  json('number', '流程编号', 'JSON 对象：复用 odoc 编号规则配置'),
  json('supervise', '督办设置', 'JSON 对象：督办范围/规则'),
  json('createDoc', '流程创建文档', 'JSON 对象：建文设置'),
  json('subflow', '子流程', 'JSON 对象：子流程触发与回写规则'),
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
  json('superviseSet', '督办设置', 'JSON 对象：既有规范 superviseSet'),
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

/** 既有规范 独立 pathSet 路由：以高级设置中的 JSON 字段承载，避免新建 18 张表。 */
export const PATHSET_SETTINGS_FIELDS: FormField[] = ADVANCED_SETTINGS_FIELDS.filter((f) =>
  [
    'superviseSet', 'nodeSet', 'addInOperate', 'selectNextflow', 'group', 'operatorSet', 'formLog',
    'nodeMore', 'formContent', 'newShowTemplate', 'linkAgeViewAttr', 'workflowPlan', 'workflowToMode',
    'workflowToDoc', 'functionManager', 'numberSet', 'browserData',
  ].includes(f.key),
);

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
