import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  message,
} from 'antd';
import { DeleteOutlined, EditOutlined, HolderOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { pickPayload } from '@/utils/utils';
import { listCustomActions, WfProcessNode, WfCustomAction } from '@/services/workflow';
import { FormFieldBrief } from './LinkInfoPanel';
import CustomActionRegisterModal from './CustomActionRegisterModal';
import { getActiveModeler } from './bpmnModelerHolder';
import { getWfNodeExt, setWfNodeExt } from './bpmnExtension';
import { EXTRA_OPERATE_TYPES, FAIL_MODES } from './wfDict';
import {
  buildExtJson,
  buildExtraOperateConfig,
  extraOperateCommand,
  extraOperateLabel,
  isExtraItemConfigured,
  nodeSettings,
  normalizeExtraOperate,
  ExtraOperateItem,
} from './nodeSettings';

export type ExtraOperateField = 'preOperate' | 'postOperate';

export interface NodeExtraOperateModalProps {
  open: boolean;
  defId: any;
  /** 目标设置项：节点前 / 节点后附加操作 */
  field: ExtraOperateField;
  /** 自定义标题（流程级特殊附加操作复用同一弹窗时传入） */
  displayLabel?: string;
  /** 所属节点（草稿行由调用方组装成带 extJson 的伪节点） */
  node?: WfProcessNode;
  /** 表单字段（「字段赋值」页签的字段下拉来源） */
  formFields?: FormFieldBrief[];
  /** 当前流程是否已绑定表单（用于区分「未绑定表单」与「表单没有字段」两种提示） */
  formBound?: boolean;
  /** 已绑定表单的名称（提示文案展示用） */
  formName?: string;
  /** 草稿模式：不落库，仅通过 onSaved 回传新的 extJson */
  draftMode?: boolean;
  onSaved?: (nodeKey: string, extJson: string) => void;
  onClose: () => void;
}

/** 「外部接口」页签的动作类型（按：自定义接口动作 / 其它接口类动作） */
const API_TYPES = [
  // 按「外部接口 → 自定义接口动作」：选用「注册自定义接口」登记的 Java 动作类
  { value: 'customAction', label: '自定义接口动作' },
  { value: 'callApi', label: 'HTTP 接口(GET)' },
  { value: 'updateTable', label: '更新业务表' },
  { value: 'sendMsg', label: '发送消息' },
  { value: 'script', label: '自定义脚本' },
];

/** 动作类型的「来源 / 内容」输入项落到明细的哪个字段（决定映射出的执行命令） */
const API_TARGET_META: Record<string, { field: 'target' | 'payload' | 'script'; label: string; ph: string; hint?: string }> = {
  customAction: {
    field: 'target',
    label: '接口动作',
    ph: '选择已注册的自定义接口动作',
    hint: '执行时由后端反射实例化该动作类并调用 execute(WfActionRequest)；SOAP/WebService、ESB、SAP 请注册自定义接口动作接入（不设专用类型）',
  },
  callApi: {
    field: 'target',
    label: '接口来源',
    ph: 'https://api.xxx.com/notify',
    hint: '执行器仅发 GET；需开启 blade.workflow.action.http-enabled',
  },
  updateTable: {
    field: 'payload',
    label: '执行 SQL',
    ph: 'update biz_order set status=2 where id=${billId}',
    hint: '映射为 dml:内容，请写完整 SQL',
  },
  sendMsg: {
    field: 'payload',
    label: '消息内容',
    ph: '您有一张单据待处理',
    hint: '消息通道已接入：接收人填用户ID（多个逗号分隔）或 ${operator} 等表达式',
  },
  script: {
    field: 'script',
    label: '脚本内容',
    ph: 'field:status=2（支持多行）',
    hint: '按前缀分派执行（http(s):// / sql: / dml: / field: / set: / action:）；差旅业财联动请用下方快速模板',
  },
};

/** 差旅业财联动预设：按节点自动填入节点后脚本，避免实施人员手抄 action 命令。 */
const TF_FINANCE_SCRIPTS: Record<string, string> = {
  Task_Create: 'action:travel_finance_ledger|{"op":"init"}',
  Task_DeptLeader: 'action:travel_finance_ledger|{"op":"init"}',
  Task_Submit: 'action:travel_finance_ledger|{"op":"recalc"}',
  Task_Deliver: 'action:travel_finance_ledger|{"op":"deliver"}',
  Task_FinReview: 'action:travel_finance_ledger|{"op":"approve"}',
  Task_PaymentDraft:
    'action:travel_finance_ledger|{"op":"reserve","amount":"600.00"}\n' +
    'action:travel_finance_ledger|{"op":"reserve","amount":"400.00"}',
  Task_Cashier: 'action:travel_finance_ledger|{"op":"confirmAll"}',
  Task_OaProgress: 'action:travel_finance_ledger|{"op":"project"}',
};

const TF_FINANCE_PRESETS = [
  { value: 'auto', label: '按当前节点自动选择（推荐）' },
  { value: 'Task_DeptLeader', label: '部门主管审批后：初始化台账' },
  { value: 'Task_Submit', label: '提交报销后：后端重算' },
  { value: 'Task_Deliver', label: '交接财务后：同源幂等' },
  { value: 'Task_FinReview', label: '财务审核后：核准金额' },
  { value: 'Task_PaymentDraft', label: '付款安排后：分次占用' },
  { value: 'Task_Cashier', label: '出纳确认后：确认全部付款' },
  { value: 'Task_OaProgress', label: 'OA回查后：回查投影' },
];

const TF_FINANCE_REMARK: Record<string, string> = {
  init: '差旅业财联动：初始化台账并写入费用明细',
  recalc: '差旅业财联动：按明细表重算申请金额',
  deliver: '差旅业财联动：同源交接，重复提交复用原财务单',
  approve: '差旅业财联动：写入财务核准金额',
  reserve: '差旅业财联动：付款前校验可继续付款额度并占用',
  confirmAll: '差旅业财联动：确认当前实例全部待确认付款',
  project: '差旅业财联动：回查已付/占用/可继续付款并写最近确认时间',
};

/** 详情编辑弹窗（高级字段：脚本 / 执行失败时 / 备注 / 启用）——等价 既有规范 的「更多 »」 */
const DETAIL_TYPE_LABELS: Record<string, { target: string; payload: string; targetPh?: string; payloadPh?: string }> = {
  fieldAssign: { target: '目标字段', payload: '赋值表达式', targetPh: '如：amount', payloadPh: '如：${price} * ${qty}' },
  customAction: { target: '接口动作标识', payload: '（该类型不使用）', targetPh: '如：demo_log_field' },
  updateTable: { target: '业务表(说明)', payload: '执行 SQL', targetPh: '如：biz_order', payloadPh: '如：update biz_order set status=2 where id=${billId}' },
  callApi: { target: '接口地址', payload: '备注/请求体', targetPh: '如：https://api.xxx.com/notify', payloadPh: '当前执行器仅发 GET' },
  sendMsg: { target: '接收人', payload: '消息内容', targetPh: '如：${operator}', payloadPh: '如：您有一张单据待处理' },
  script: { target: '附加目标(可选)', payload: '执行参数(可选)', targetPh: '可留空', payloadPh: '可留空' },
};

let itemKeySeq = 0;
const newItemKey = () => `op_${Date.now().toString(36)}${itemKeySeq++}`;

/**
 * 节点「前 / 后附加操作」配置弹窗（按的「节点前/后附加操作」对话框）。
 *
 * 既有规范 形态（见设计稿）：
 * · 顶部两个页签：**字段赋值** / **外部接口** —— 切换「新增工具条」；
 * · 工具条就地新增：字段赋值 = 字段 + 值 + 确定；外部接口 = 动作类型 + 动作名称* + 接口来源* + 确定；
 * · 下方「节点…附加操作列表」：勾选框 + 拖柄名称 + **是否启用** + **退回时触发**；支持拖动排序、批量删除；
 * · 点名称进入「详情」编辑（脚本 / 执行失败时 / 备注等高级项）。
 *
 * 存储：ext_json.settings[preOperate|postOperate] = { items, script, scriptOnReject }
 * `script`（正常提交）/ `scriptOnReject`（退回，仅勾选「退回时触发」的条目）均为派生字段，
 * 后端按行依次执行，因此既有读取路径与旧数据行为不变。
 */
const NodeExtraOperateModal: React.FC<NodeExtraOperateModalProps> = ({
  open,
  defId,
  field,
  displayLabel,
  node,
  formFields,
  formBound,
  formName,
  draftMode,
  onSaved,
  onClose,
}) => {
  const [items, setItems] = useState<ExtraOperateItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'field' | 'api'>('field');
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  /** 拖拽排序：拖动源 / 悬停落点 */
  const [dragKey, setDragKey] = useState<string | undefined>();
  const [dragOverKey, setDragOverKey] = useState<string | undefined>();

  // 新增工具条（字段赋值 / 外部接口各一套草稿）
  const [assignField, setAssignField] = useState('');
  const [assignValue, setAssignValue] = useState('');
  const [apiType, setApiType] = useState('customAction');
  const [apiName, setApiName] = useState('');
  const [apiTarget, setApiTarget] = useState('');
  /** 已注册的自定义接口动作（动作类型=自定义接口动作 时的下拉来源） */
  const [customActions, setCustomActions] = useState<WfCustomAction[]>([]);
  /** 「注册 / 编辑自定义接口」弹窗 */
  const [registerOpen, setRegisterOpen] = useState(false);
  /** 传给注册弹窗的既有记录；不传表示新增 */
  const [registerAction, setRegisterAction] = useState<WfCustomAction | undefined>();

  const loadCustomActions = () => {
    listCustomActions()
      .then((r: any) => setCustomActions(pickPayload(r) || []))
      .catch(() => setCustomActions([]));
  };

  // 详情编辑
  const [editing, setEditing] = useState<ExtraOperateItem | undefined>();
  const [detailForm] = Form.useForm();
  const [detailType, setDetailType] = useState<string>('none');

  const fieldLabel = displayLabel || (field === 'preOperate' ? '节点前附加操作' : '节点后附加操作');

  /** 路线 B：extJson 优先读 BPMN `wf:node` 扩展；画布未就绪时回退父级传入的 node.extJson */
  const extJsonOfNode = (): string | undefined => {
    const modeler = getActiveModeler();
    const element = node?.nodeKey ? modeler?.get('elementRegistry')?.get(node.nodeKey) : undefined;
    return element ? getWfNodeExt(element)?.extJson : node?.extJson;
  };

  useEffect(() => {
    if (!open || !node) return;
    const extJson = extJsonOfNode();
    const src = extJson != null ? { ...node, extJson } : node;
    setItems(normalizeExtraOperate(nodeSettings(src)[field]).items);
    setSelectedKeys([]);
    setActiveTab('field');
    setEditing(undefined);
    setDragKey(undefined);
    setDragOverKey(undefined);
    setAssignField('');
    setAssignValue('');
    setApiType('customAction');
    setApiName('');
    setApiTarget('');
    // 已注册的自定义接口动作（动作类型=自定义接口动作 时作为下拉来源）
    loadCustomActions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, field, node?.nodeKey, node?.extJson]);

  const fieldOptions = useMemo(
    () =>
      (formFields || []).map((f) => ({
        value: f.fieldName,
        label: `${f.fieldLabel || f.fieldName}（${f.fieldName}）${
          f.scope && f.scope !== 'main' ? `·${f.scope}` : ''
        }`,
      })),
    [formFields],
  );

  // ───────────── 新增 ─────────────

  const addFieldAssign = () => {
    const f = assignField.trim();
    if (!f) {
      message.warning('请先选择或填写字段');
      return;
    }
    const v = assignValue.trim();
    setItems((prev) => [
      ...prev,
      {
        key: newItemKey(),
        name: `${f} = ${v}`.trim(),
        type: 'fieldAssign',
        target: f,
        payload: v,
        failMode: 'continue',
        enabled: true,
        triggerOnReject: false,
      },
    ]);
    setAssignField('');
    setAssignValue('');
  };

  const addApiItem = () => {
    const name = apiName.trim();
    const target = apiTarget.trim();

    // 自定义接口动作：目标是「接口动作标识」；名称可留空（自动取注册记录的接口动作名称）
    if (apiType === 'customAction') {
      const act = customActions.find((a) => String(a.actionKey) === target);
      if (!target || !act) {
        message.warning('请选择已注册的自定义接口动作（没有的话点右侧「＋」注册）');
        return;
      }
      setItems((prev) => [
        ...prev,
        {
          key: newItemKey(),
          name: name || String(act.actionName || act.actionKey || ''),
          type: 'customAction',
          target,
          failMode: 'continue',
          enabled: true,
          triggerOnReject: false,
        },
      ]);
      setApiName('');
      setApiTarget('');
      return;
    }

    if (!name) {
      message.warning('请填写动作名称');
      return;
    }
    if (!target) {
      message.warning(`请填写${API_TARGET_META[apiType]?.label || '接口来源'}`);
      return;
    }
    const meta = API_TARGET_META[apiType] || API_TARGET_META.callApi;
    const item: ExtraOperateItem = {
      key: newItemKey(),
      name,
      type: apiType,
      failMode: apiType === 'script' && target.includes('travel_finance_ledger') ? 'stop' : 'continue',
      enabled: true,
      triggerOnReject: false,
    };
    (item as any)[meta.field] = target;
    setItems((prev) => [...prev, item]);
    setApiName('');
    setApiTarget('');
  };

  // ───────────── 行内编辑 / 删除 / 排序 ─────────────

  const patchItem = (key: string, patch: Partial<ExtraOperateItem>) =>
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  const removeSelected = () => {
    const del = new Set(selectedKeys.map(String));
    setItems((prev) => prev.filter((i) => !del.has(i.key)));
    setSelectedKeys([]);
  };

  const moveTo = (fromKey: string, toKey: string) => {
    if (!fromKey || !toKey || fromKey === toKey) return;
    setItems((prev) => {
      const from = prev.findIndex((i) => i.key === fromKey);
      const to = prev.findIndex((i) => i.key === toKey);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [cur] = next.splice(from, 1);
      next.splice(to, 0, cur);
      return next;
    });
  };

  // ───────────── 详情编辑弹窗 ─────────────

  const openDetail = (item: ExtraOperateItem) => {
    setDetailType(item.type || 'none');
    setEditing(item);
    detailForm.setFieldsValue({
      name: item.name || '',
      type: item.type || 'none',
      target: item.target || '',
      payload: item.payload || '',
      script: item.script || '',
      failMode: item.failMode || 'continue',
      remark: item.remark || '',
      enabled: item.enabled !== false,
    });
  };

  const commitDetail = async () => {
    if (!editing) return;
    let values: any;
    try {
      values = await detailForm.validateFields();
    } catch {
      return;
    }
    const t = values.type || 'none';
    const next: ExtraOperateItem = {
      ...editing,
      name: (values.name || '').trim(),
      type: t,
      target: t === 'none' ? '' : values.target || '',
      payload: t === 'none' ? '' : values.payload || '',
      script: values.script || '',
      failMode: values.failMode || 'continue',
      remark: values.remark || '',
      enabled: values.enabled !== false,
    };
    patchItem(next.key, next);
    setEditing(undefined);
  };

  const resolveTfFinanceScript = (preset: string) => {
    const nodeKey = preset === 'auto' ? String(node?.nodeKey || '') : preset;
    const script = TF_FINANCE_SCRIPTS[nodeKey];
    const label = TF_FINANCE_PRESETS.find((p) => p.value === nodeKey)?.label || nodeKey;
    return { nodeKey, script, label };
  };

  const applyTfFinancePreset = (preset: string) => {
    const { nodeKey, script, label } = resolveTfFinanceScript(preset);
    if (!script) {
      message.warning('当前节点没有差旅业财联动预设；请选择具体模板或自定义脚本');
      return;
    }
    const op = (script.match(/"op":"([a-zA-Z]+)"/) || [])[1] || 'init';
    detailForm.setFieldsValue({
      name: `差旅业财联动-${label.split('：')[1] || label}`,
      type: 'script',
      target: '',
      payload: '',
      script,
      failMode: 'stop',
      remark: TF_FINANCE_REMARK[op] || '差旅业财联动节点后规则',
      enabled: true,
    });
    setDetailType('script');
    message.success('已按当前节点填入预设脚本，请确认后点「确定」');
  };

  const applyApiScriptPreset = (preset: string) => {
    const { script, label } = resolveTfFinanceScript(preset);
    if (!script) {
      message.warning('当前节点没有差旅业财联动预设；请选择具体模板或自定义脚本');
      return;
    }
    setApiType('script');
    setApiTarget(script);
    if (!apiName.trim()) {
      setApiName(`差旅业财联动-${label.split('：')[1] || label}`);
    }
    message.success('已填入脚本，点「确定」加入列表后再点「保存」');
  };

  const detailLabels = DETAIL_TYPE_LABELS[detailType] || DETAIL_TYPE_LABELS.script;
  const wTarget = Form.useWatch('target', detailForm);
  const wPayload = Form.useWatch('payload', detailForm);
  const wScript = Form.useWatch('script', detailForm);
  const previewCmd = editing
    ? extraOperateCommand({
        ...editing,
        type: detailType,
        target: wTarget,
        payload: wPayload,
        script: wScript,
      })
    : '';

  // ───────────── 保存 ─────────────

  const handleOk = async () => {
    if (!node?.nodeKey) return;
    if (editing) {
      message.warning('请先完成「详情」弹窗的编辑（点确定或取消）');
      return;
    }
    const kept = items.filter(isExtraItemConfigured);
    if (kept.length !== items.length) {
      message.warning(`已忽略 ${items.length - kept.length} 条未配置的附加操作`);
    }
    const cfg = buildExtraOperateConfig(kept);
    // 路线 B：以 BPMN 扩展里的 extJson 为基准重建，避免覆盖掉画布上已有的其它设置项
    const extJson = buildExtJson({ ...node, extJson: extJsonOfNode() }, (s) => {
      s[field] = cfg;
    });

    setSaving(true);
    try {
      if (draftMode) {
        onSaved?.(node.nodeKey, extJson);
        onClose();
        return;
      }
      const modeler = getActiveModeler();
      const element = modeler?.get('elementRegistry')?.get(node.nodeKey);
      if (!element) {
        message.error('画布未就绪，无法保存');
        return;
      }
      const ext = getWfNodeExt(element) || {};
      setWfNodeExt(modeler, element, { ...ext, extJson });
      onSaved?.(node.nodeKey, extJson);
      message.success(`${fieldLabel}已保存（已写入 BPMN 扩展）`);
      onClose();
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const apiMeta = API_TARGET_META[apiType] || API_TARGET_META.callApi;

  const columns: any[] = [
    {
      title: fieldLabel,
      dataIndex: 'name',
      render: (_: any, r: ExtraOperateItem) => (
        <Space size={6}>
          <span
            draggable
            title="按住拖动调整执行顺序"
            style={{ cursor: 'grab', color: 'var(--th-text-tertiary, #999)', display: 'inline-flex', alignItems: 'center' }}
            onDragStart={(e) => {
              setDragKey(r.key);
              e.dataTransfer.effectAllowed = 'move';
              // Firefox 需 setData 才会真正启动拖拽
              e.dataTransfer.setData('text/plain', String(r.key));
            }}
            onDragEnd={() => {
              setDragKey(undefined);
              setDragOverKey(undefined);
            }}
          >
            <HolderOutlined />
          </span>
          <Button
            type="link"
            size="small"
            style={{ padding: 0, height: 'auto' }}
            title="点击编辑详情（脚本 / 执行失败时 / 备注）"
            onClick={() => openDetail(r)}
          >
            {extraOperateLabel(r) || '未命名'}
          </Button>
        </Space>
      ),
    },
    {
      title: '是否启用',
      dataIndex: 'enabled',
      width: 120,
      render: (enabled: boolean, r: ExtraOperateItem) => (
        <Switch size="small" checked={enabled !== false} onChange={(v) => patchItem(r.key, { enabled: v })} />
      ),
    },
    {
      title: '退回时触发',
      dataIndex: 'triggerOnReject',
      width: 120,
      render: (v: boolean, r: ExtraOperateItem) => (
        <Checkbox
          checked={v === true}
          onChange={(e) => patchItem(r.key, { triggerOnReject: e.target.checked })}
        />
      ),
    },
  ];

  return (
    <>
      <Modal
        title={fieldLabel}
        open={open}
        onCancel={onClose}
        onOk={handleOk}
        confirmLoading={saving}
        destroyOnHidden
        width={920}
        okText="保存"
        cancelText="取消"
      >
        <Tabs
          activeKey={activeTab}
          onChange={(k) => setActiveTab(k as 'field' | 'api')}
          items={[
            {
              key: 'field',
              label: '字段赋值',
              children: (
                <Space direction="vertical" style={{ width: '100%' }} size={6}>
                  <Space wrap>
                    {fieldOptions.length ? (
                      <Select
                        showSearch
                        allowClear
                        optionFilterProp="label"
                        style={{ width: 280 }}
                        value={assignField || undefined}
                        options={fieldOptions}
                        onChange={(v) => setAssignField(v ? String(v) : '')}
                        placeholder="下拉选择字段"
                      />
                    ) : (
                      <Input
                        style={{ width: 280 }}
                        value={assignField}
                        onChange={(e) => setAssignField(e.target.value)}
                        placeholder="表单暂无字段，可手工输入字段名"
                        allowClear
                      />
                    )}
                    <span style={{ color: 'var(--th-text-tertiary, #999)' }}>=</span>
                    <Input
                      style={{ width: 260 }}
                      value={assignValue}
                      onChange={(e) => setAssignValue(e.target.value)}
                      placeholder="值 / 表达式，如：业务审批"
                      allowClear
                    />
                    <Button type="primary" onClick={addFieldAssign}>
                      确定
                    </Button>
                  </Space>
                  {!fieldOptions.length && (
                    <span style={{ color: formBound ? 'var(--th-text-quaternary, #8c8c8c)' : 'var(--th-warning, #faad14)', fontSize: 12 }}>
                      {formBound
                        ? `当前流程已绑定表单${
                            formName ? `「${formName}」` : ''
                          }，但该表单还没有任何字段（主表/明细表都没有）——请先到表单设计里添加字段；现在只能手工输入字段名，加好字段后这里会变成下拉选择。`
                        : '当前流程尚未绑定表单，请到「基础设置」选择表单；现在只能手工输入字段名。'}
                    </span>
                  )}
                </Space>
              ),
            },
            {
              key: 'api',
              label: '外部接口',
              children: (
                <>
                <Space wrap>
                  <Select
                    style={{ width: 180 }}
                    value={apiType}
                    options={API_TYPES}
                    onChange={(v) => {
                      setApiType(String(v));
                      setApiTarget('');
                    }}
                  />
                  <Input
                    style={{ width: 200 }}
                    value={apiName}
                    onChange={(e) => setApiName(e.target.value)}
                    placeholder="动作名称"
                    allowClear
                  />
                  <span style={{ color: 'var(--th-error, #ff4d4f)' }}>*</span>
                  {apiType === 'customAction' ? (
                    <>
                      <Select
                        showSearch
                        allowClear
                        optionFilterProp="label"
                        style={{ width: 300 }}
                        value={apiTarget || undefined}
                        options={customActions.map((a) => ({
                          value: String(a.actionKey),
                          label: `${a.actionName || a.actionKey}（${a.actionKey}）${a.sourceStatus === 'PENDING' ? '［待审核］' : ''}`,
                        }))}
                        onChange={(v) => {
                          const key = v ? String(v) : '';
                          setApiTarget(key);
                          const act = customActions.find((a) => String(a.actionKey) === key);
                          if (act && !apiName.trim()) {
                            setApiName(String(act.actionName || act.actionKey || ''));
                          }
                        }}
                        placeholder="选择已注册的自定义接口动作"
                        notFoundContent="暂无已注册动作，点右侧「＋」注册"
                      />
                      <Button
                        icon={<PlusOutlined />}
                        title="注册自定义接口（Java 动作类）"
                        onClick={() => {
                          setRegisterAction(undefined);
                          setRegisterOpen(true);
                        }}
                      />
                      <Button
                        icon={<EditOutlined />}
                        title="编辑选中的自定义接口动作"
                        disabled={!apiTarget}
                        onClick={() => {
                          const act = customActions.find((a) => String(a.actionKey) === apiTarget);
                          if (!act) {
                            message.warning('请先选择要编辑的自定义接口动作');
                            return;
                          }
                          setRegisterAction(act);
                          setRegisterOpen(true);
                        }}
                      />
                      <span style={{ color: 'var(--th-text-quaternary, #bbb)', fontSize: 12 }}>
                        选中后可编辑/审核；新增动作类可加入工程，或开启在线源码后提交审核
                      </span>
                    </>
                  ) : (
                    <Input
                      style={{ width: 300 }}
                      value={apiTarget}
                      onChange={(e) => setApiTarget(e.target.value)}
                      placeholder={apiType === 'script' ? 'action:travel_finance_ledger|{"op":"recalc"}' : apiMeta.label}
                      suffix={<SearchOutlined style={{ color: 'var(--th-text-quaternary, #bbb)' }} />}
                      allowClear
                    />
                  )}
                  <span style={{ color: 'var(--th-error, #ff4d4f)' }}>*</span>
                  <Button type="primary" onClick={addApiItem}>
                    确定
                  </Button>
                  {apiType === 'script' && (
                    <>
                      <Select
                        style={{ width: 260 }}
                        options={TF_FINANCE_PRESETS}
                        onChange={applyApiScriptPreset}
                        placeholder="差旅业财联动快速模板"
                        allowClear
                      />
                      <span style={{ fontSize: 12, color: 'var(--th-text-tertiary, #999)' }}>
                        选模板自动填脚本；动作名称可留空
                      </span>
                    </>
                  )}
                </Space>
                {apiType === 'script' && (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginTop: 8 }}
                    message="自定义脚本用法"
                    description={
                      <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                        <div>动作名称：给这条操作起个名字，如“提交报销后重算”。</div>
                        <div>脚本内容：填一条命令，如 <code>action:travel_finance_ledger|{"{"}"op":"recalc"{"}"}</code>。</div>
                        <div>多行按行依次执行；建议选“差旅业财联动快速模板”自动生成。</div>
                      </div>
                    }
                  />
                )}
                </>
              ),
            },
          ]}
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            margin: '4px 0 8px',
          }}
        >
          <span style={{ fontWeight: 600 }}>{fieldLabel}列表</span>
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            disabled={!selectedKeys.length}
            onClick={removeSelected}
          >
            删除选中{selectedKeys.length ? `（${selectedKeys.length}）` : ''}
          </Button>
        </div>

        <Table
          size="small"
          rowKey="key"
          pagination={false}
          dataSource={items}
          columns={columns}
          scroll={{ y: 300 }}
          locale={{ emptyText: '暂无附加操作，用上方工具条添加' }}
          rowSelection={{
            selectedRowKeys: selectedKeys,
            onChange: (keys) => setSelectedKeys(keys),
          }}
          rowClassName={(r: ExtraOperateItem) =>
            dragKey && dragOverKey && r.key === dragOverKey && r.key !== dragKey ? 'wf-row-dragover' : ''
          }
          onRow={(r: ExtraOperateItem) => ({
            onDragOver: (e: React.DragEvent) => {
              if (!dragKey || r.key === dragKey) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverKey !== r.key) setDragOverKey(r.key);
            },
            onDrop: (e: React.DragEvent) => {
              if (!dragKey || r.key === dragKey) return;
              e.preventDefault();
              moveTo(dragKey, r.key);
              setDragKey(undefined);
              setDragOverKey(undefined);
            },
          })}
        />

        <Alert
          type="info"
          showIcon
          style={{ marginTop: 8 }}
          message="列表按顺序依次执行；「是否启用」控制该条是否执行；「退回时触发」勾选后，退回场景也会执行该条（不勾选则仅正常提交时执行）。"
        />
      </Modal>

      <Modal
        title={`附加操作详情（${extraOperateLabel(editing || { key: '', type: 'none' })}）`}
        open={!!editing}
        onCancel={() => setEditing(undefined)}
        onOk={commitDetail}
        destroyOnHidden
        width={640}
        okText="确定"
        cancelText="取消"
      >
        {/* 给 Form 加 name：antd 会据此为所有字段 id 加前缀，避免 Form.Item name="name" 生成为裸 id="name" 顶替 window.name，
            触发 react-dom 的 reactName.nodeName.toLowerCase is not a function */}
        <Form form={detailForm} layout="vertical" name="nodeExtraOperate" initialValues={{ type: 'none', failMode: 'continue', enabled: true }}>
          <Form.Item name="name" label="操作名称">
            <Input placeholder="留空则按类型/字段自动显示" allowClear />
          </Form.Item>

          <Form.Item name="type" label="操作类型" rules={[{ required: true, message: '请选择操作类型' }]}>
            <Select options={EXTRA_OPERATE_TYPES} onChange={(v) => setDetailType(String(v))} style={{ width: 220 }} />
          </Form.Item>

          <Form.Item
            label="快速模板（差旅业财联动）"
            extra="选择后自动填入脚本、失败策略=中断和说明；普通流程不必使用"
          >
            <Select
              options={TF_FINANCE_PRESETS}
              onChange={applyTfFinancePreset}
              placeholder="例如：按当前节点自动选择"
              allowClear
            />
          </Form.Item>

          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="脚本示例"
            description={
              <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                <div>初始化：<code>action:travel_finance_ledger|{"{"}"op":"init"{"}"}</code></div>
                <div>重算：<code>action:travel_finance_ledger|{"{"}"op":"recalc"{"}"}</code></div>
                <div>付款占用（多行按行执行）：</div>
                <div><code>action:travel_finance_ledger|{"{"}"op":"reserve","amount":"600.00"{"}"}</code></div>
                <div><code>action:travel_finance_ledger|{"{"}"op":"reserve","amount":"400.00"{"}"}</code></div>
                <div>确认全部付款：<code>action:travel_finance_ledger|{"{"}"op":"confirmAll"{"}"}</code></div>
                <div>建议挂在「节点后附加操作」；如用模板请选择「中断」，避免规则失败仍继续流转。</div>
              </div>
            }
          />

          {detailType !== 'none' && (
            <>
              <Form.Item name="target" label={detailLabels.target}>
                <Input placeholder={detailLabels.targetPh} allowClear />
              </Form.Item>
              <Form.Item name="payload" label={detailLabels.payload}>
                <Input.TextArea rows={3} placeholder={detailLabels.payloadPh} />
              </Form.Item>
            </>
          )}

          <Form.Item
            name="script"
            label="自定义脚本"
            extra="前缀 http(s):// / sql: / dml: / field: / set: / action: 会被执行器分派；支持多行，按行依次执行。差旅业财联动请优先使用上方快速模板。"
          >
            <Input.TextArea
              rows={4}
              placeholder={'// 例：\n// field:status=2\n// dml:update biz_order set status=2 where id=1\n// action:travel_finance_ledger|{"op":"recalc"}'}
            />
          </Form.Item>

          <Form.Item name="failMode" label="执行失败时">
            <Radio.Group options={FAIL_MODES.map((o) => ({ label: o.label, value: o.value }))} />
          </Form.Item>

          <Form.Item name="remark" label="备注">
            <Input placeholder="便于维护的说明文字" allowClear />
          </Form.Item>

          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>

        {previewCmd && (
          <Alert
            type="success"
            showIcon
            message="该条实际执行命令"
            description={<span style={{ fontFamily: 'monospace' }}>{previewCmd}</span>}
          />
        )}
      </Modal>

      {/* 注册自定义接口（按）：登记 Java 动作类供「自定义接口动作」选用 */}
      <CustomActionRegisterModal
        open={registerOpen}
        action={registerAction}
        onClose={() => {
          setRegisterOpen(false);
          setRegisterAction(undefined);
        }}
        onSaved={(saved) => {
          loadCustomActions();
          if (saved?.actionKey) {
            setApiType('customAction');
            setApiTarget(String(saved.actionKey));
            setApiName(String(saved.actionName || saved.actionKey));
          }
        }}
      />
    </>
  );
};

export default NodeExtraOperateModal;
