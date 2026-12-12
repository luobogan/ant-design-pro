import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
} from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import { WfNodeOperator, WfProcessNode } from '@/services/workflow';
import { getActiveModeler, onActiveModelerChange } from './bpmnModelerHolder';
import { getWfNodeExt, setWfNodeExt, WfFieldPerm } from './bpmnExtension';
import { readNodeOperators } from './nodeOperatorIO';
import { PersonOrgValueText } from '@/components/FormMode/PersonOrgPicker';
import NodeOperatorModal, { describeOperatorCondition } from './NodeOperatorModal';
import NodeOperateMenuModal from './NodeOperateMenuModal';
import NodeExtraOperateModal from './NodeExtraOperateModal';
import { FormFieldBrief } from './LinkInfoPanel';
import {
  isSettingConfigured,
  isExtraOperateConfigured,
  SETTING_DEFS,
  settingConfiguredCount,
  SettingDef,
  SettingField,
} from './nodeSettings';
import {
  BHXJ,
  MERGE_TYPES,
  NODE_TYPES,
  OP_TYPES,
  FORM_CONTENT_OPTIONS,
  SIGN_ORDERS,
  scopeLabel,
} from './wfDict';

/**
 * 字段权限三维度（按workflow_nodeform 的 isview / iseditable / ismandatory）。
 *
 * 三维度是**权威值**；后端同时下发 `perm` 兼容派生列（0隐藏/1只读/2可编辑/3必填）。
 */
interface PermTriple {
  visible: boolean;
  editable: boolean;
  required: boolean;
}

/** perm 兼容列 → 三维度（仅用于老数据/老后端回退） */
const permToTriple = (p?: number): PermTriple => {
  const v = p == null ? 2 : p;
  return { visible: v >= 1, editable: v >= 2, required: v === 3 };
};

/** 三维度 → perm 兼容列（提交时一并发，保证老消费方继续可用） */
const tripleToPerm = (t: PermTriple): 0 | 1 | 2 | 3 =>
  !t.visible ? 0 : t.required ? 3 : t.editable ? 2 : 1;

/** 操作者 opType（落库值）→ 人员组织选择器的 browserType；无对象型（所有人/创建人本人/上级/本部门）返回 null。 */
const OP_PICKER_BT: Record<number, number | null> = {
  3: 1, // 人员
  1: 2, // 部门
  30: 18, // 分部（PersonOrgPicker browserType=18）
  2: 3, // 角色
  58: 4, // 岗位
};

// 操作者双向映射（BPMN 扩展 ↔ 本地编辑模型）已收口到 `nodeOperatorIO.ts`，
// 与「节点信息」列表共用同一实现，避免两处读源/映射漂移。

// 既有规范 风格「节点设置」项的 schema 已抽到 `nodeSettings.ts`（与「节点信息」可编辑列表共用），
// 这里只负责纵向面板形态的渲染；统一存到 wf_process_node.ext_json.settings。

const ROW_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '6px 10px',
  borderBottom: '1px solid var(--th-border, #f0f0f0)',
};

export interface NodeDetailProps {
  defId: any;
  /** 当前节点（由画布选中驱动） */
  node?: WfProcessNode;
  /** 当前流程的全部节点：供 `nodeMultiSelect`（如「可见节点」）生成下拉选项 */
  nodes?: WfProcessNode[];
  formFields: FormFieldBrief[];
  formId?: string;
  formName?: string;
  /** 节点名称变更后回调（同步画布节点标签，沿用既有 renameEvt 通道） */
  onSaved?: (nodeKey: string, name: string) => void;
  /** 节点属性写库成功后通知父级，就地更新 nodes */
  onPatch?: (nodeKey: string, patch: Partial<WfProcessNode>) => void;
  /** 打开「生成表单布局」（Excel 布局设计器） */
  onOpenLayout?: (nodeKey: string) => void;
  /**
   * 打开「设置表单内容」弹框（显示模式 / 显示模板设置）。
   * 提供时「表单布局」tab 优先弹此框（与「节点信息 → 设计」保持一致），
   * 由框内「初始化 / 显示模板」再进入 Excel 布局设计器。
   */
  onDesignFormContent?: (node: WfProcessNode) => void;
  /** 受控激活的页签 key（如 'perm' 字段权限）；由「设置表单内容」弹框跳转用 */
  activeTab?: string;
  /** 页签切换回调（配合 activeTab 受控） */
  onTabChange?: (key: string) => void;
}

/**
 * 节点详情（当前节点）。
 *
 * 按「流转设置 → 节点信息」的内嵌面板形态：内容全部由**当前选中节点**驱动，
 * 分五个分区——基本属性 / 操作者 / 字段权限 / 节点设置（extJson.settings）/ 表单布局。
 * 所有保存都是「即改即存」（画布自动保存 saveBpmn 按 `wf:` 扩展整体覆盖写回），
 * 名称改动额外经 onSaved 回写画布节点标签。
 *
 * 「操作者」分区为**只读摘要**：其编辑（组名 / 可见性 / 类型 / 对象 / 安全级别 / 会签 /
 * 生效条件 / 协办 / 同步到其它节点）全部由 `NodeOperatorModal` 承担——与「节点信息」列表
 * 共用同一实现，避免两套 UI 各自演进导致能力漂移或写坏组内数据。
 */
const NodeDetail: React.FC<NodeDetailProps> = ({
  defId,
  node,
  nodes,
  formFields,
  formId,
  formName,
  onSaved,
  onPatch,
  onOpenLayout,
  onDesignFormContent,
  activeTab,
  onTabChange,
}) => {
  const nodeKey = node?.nodeKey;
  const [baseForm] = Form.useForm();
  const [settingForm] = Form.useForm();
  /** 基本属性按节点类型显示：会签/退回等办理类属性按节点类型过滤 */
  const nodeTypeValue = Form.useWatch('nodeType', baseForm) ?? node?.nodeType;
  const baseIsGateway = Number(nodeTypeValue) === 7;
  const canSignOrder = [1, 2].includes(Number(nodeTypeValue));
  const canReject = [1, 2, 5, 6].includes(Number(nodeTypeValue));
  const [savingBase, setSavingBase] = useState(false);
  const [operators, setOperators] = useState<WfNodeOperator[]>([]);
  /** 「编辑操作组」弹窗（复用 NodeOperatorModal，单一实现） */
  const [opOpen, setOpOpen] = useState(false);
  const [permMap, setPermMap] = useState<Record<string, PermTriple>>({});
  const [savingPerm, setSavingPerm] = useState(false);
  /** 节点扩展属性（原样保存，只改其中的 sign / settings） */
  const [ext, setExt] = useState<Record<string, any>>({});
  const [settingKey, setSettingKey] = useState<string | undefined>();

  /** 网关配置：复杂网关 activationCondition + 事件网关事件 + 并行汇聚的分支数阈值 */
  const [gatewayKind, setGatewayKind] = useState('');
  const [gatewayIsJoin, setGatewayIsJoin] = useState(false);
  const [gatewayCfg, setGatewayCfg] = useState<{
    activation: string;
    events: { id: string; name: string; type: string; timerKind: string; timerValue: string; refName: string }[];
    mergeType: number;
    passNum: number;
  }>({ activation: '', events: [], mergeType: 0, passNum: 0 });
  /** 当前网关配置的归属，防止跨节点串写 */
  const gatewayCfgOwner = useRef<{ nodeKey?: string; boId?: string; type?: string; incoming?: number } | null>(null);
  const [gatewayDirty, setGatewayDirty] = useState(false);

  const settings: Record<string, any> = useMemo(
    () => (ext.settings && typeof ext.settings === 'object' ? ext.settings : {}),
    [ext],
  );

  // 选中网关时，从画布真实 BPMN 元素读取网关子类型和下游中间捕获事件定义。
  // 先清空再读取，保证切换节点/画布未就绪时不会残留上一个网关的配置。
  useEffect(() => {
    let disposed = false;
    setGatewayKind('');
    setGatewayIsJoin(false);
    setGatewayCfg({ activation: '', events: [], mergeType: 0, passNum: 0 });
    setGatewayDirty(false);
    gatewayCfgOwner.current = null;

    const reload = () => {
      if (disposed) return;
      if (Number(node?.nodeType) !== 7 || !nodeKey) return;
      const modeler: any = getActiveModeler();
      const el = modeler?.get('elementRegistry')?.get(nodeKey);
      const bo: any = el?.businessObject;
      if (!bo) return;
      const incomingCount = (bo.incoming || []).length;
      const isParallelJoin = String(bo.$type || '').includes('ParallelGateway') && incomingCount > 1;
      const wfExt = getWfNodeExt(el);
      setGatewayKind(String(bo.$type || ''));
      setGatewayIsJoin(isParallelJoin);
      const events = (bo.outgoing || [])
        .map((f: any) => f?.targetRef)
        .filter(
          (t: any) =>
            t &&
            (String(t.$type || '').includes('IntermediateCatchEvent') ||
              String(t.$type || '').includes('ReceiveTask')),
        )
        .map((t: any) => {
          const ed: any = (t.eventDefinitions || [])[0];
          const rawType = String(ed?.$type || '');
          const type = rawType.includes('Timer')
            ? 'Timer'
            : rawType.includes('Message')
              ? 'Message'
              : rawType.includes('Signal')
                ? 'Signal'
                : rawType || 'None';
          let timerKind = 'timeDuration';
          let timerValue = '';
          if (type === 'Timer') {
            if (ed.timeDate) timerKind = 'timeDate';
            else if (ed.timeCycle) timerKind = 'timeCycle';
            timerValue = ed.timeDuration?.body || ed.timeDate?.body || ed.timeCycle?.body || '';
          }
          return {
            id: String(t.id || ''),
            name: String(t.name || t.id || ''),
            type,
            timerKind,
            timerValue,
            refName: String(ed?.messageRef?.name || ed?.signalRef?.name || ''),
          };
        });
      setGatewayCfg({
        activation: String(bo.activationCondition?.body || ''),
        events,
        mergeType: Number(wfExt?.mergeType ?? 0),
        passNum: Number(wfExt?.passNum ?? 0),
      });
      gatewayCfgOwner.current = {
        nodeKey,
        boId: String(bo.id || ''),
        type: String(bo.$type || ''),
        incoming: incomingCount,
      };
      setGatewayDirty(false);
    };

    reload();
    const modeler: any = getActiveModeler();
    const eventBus: any = modeler?.get?.('eventBus');
    eventBus?.on('commandStack.changed', reload);
    const offModeler = onActiveModelerChange(() => reload());
    return () => {
      disposed = true;
      eventBus?.off?.('commandStack.changed', reload);
      offModeler();
    };
  }, [nodeKey, node?.nodeType]);

  /**
   * 字段权限用的字段清单：按 `scope|fieldName` 去重（防御性）。
   *
   * 说明：同一 `fieldName` 会按作用域各出现一条（main + dt{n}，明细表字段权限），**这不是重复**，
   * 去重不会合并它们；只有后端真的吐回完全相同的 `scope|fieldName` 行时才会被折叠，
   * 避免权限矩阵出现重复行、并把重复条目写进 `wf:fieldPerm`（同键多条、后者覆盖前者）。
   */
  const permFields = useMemo(() => {
    const seen = new Set<string>();
    return (formFields || []).filter((f) => {
      const k = `${f.scope}|${f.fieldName}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [formFields]);

  // 切换节点：回填基本属性、解析 extJson、加载操作者与字段权限
  useEffect(() => {
    if (!nodeKey) return;
    setSettingKey(undefined);
    const parsed: Record<string, any> = (() => {
      try {
        return node?.extJson ? JSON.parse(node.extJson) : {};
      } catch {
        return {};
      }
    })();
    // 节点设置：优先 extJson.settings，缺省用旧 timeoutHours/remind 兜底
    if (!parsed.settings) {
      parsed.settings = {
        timeout: {
          hours: parsed.timeoutHours ?? 0,
          remind: parsed.remind === 1 || parsed.remind === true,
        },
      };
    }
    setExt(parsed);
    baseForm.setFieldsValue({
      nodeName: node?.nodeName,
      nodeType: node?.nodeType ?? 1,
      signOrder: node?.signOrder ?? 0,
      allowReject: node?.allowReject === 1,
    });
    // 操作者：BPMN 优先；缺失时回退 REST 并就地迁移到 BPMN（路线 B 单一事实源）
    const modeler = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    if (element) {
      // 操作者：BPMN 优先；缺失时回退 REST 并就地迁移写回 BPMN（共享实现见 nodeOperatorIO）
      readNodeOperators(defId, nodeKey)
        .then(setOperators)
        .catch(() => setOperators([]));
      const bpmnExt = getWfNodeExt(element);
      // 字段权限：仅读 BPMN wf:node.fieldPerm（路线 B 唯一事实源，P6 停写后不再回退 REST）
      const map: Record<string, PermTriple> = {};
      if (bpmnExt?.fieldPerm && bpmnExt.fieldPerm.length) {
        (bpmnExt.fieldPerm || []).forEach((f: WfFieldPerm) => {
          // 三维度是权威值（P3-5 定稿）；仅当三维度齐备时使用，否则回退 perm 兼容派生列（老数据）
          if (f.visible != null && f.editable != null) {
            map[`${f.scope ?? 'main'}|${f.field}`] = {
              visible: f.visible === '1',
              editable: f.editable === '1',
              required: f.required === '1',
            };
          } else {
            map[`${f.scope ?? 'main'}|${f.field}`] = permToTriple(parseInt(f.perm ?? '2', 10));
          }
        });
      }
      // 未配置过的字段默认「显示 + 可编辑」（与升级前 perm=2 行为一致）
      permFields.forEach((f) => {
        const k = `${f.scope}|${f.fieldName}`;
        if (map[k] == null) map[k] = permToTriple(2);
      });
      setPermMap(map);
    } else {
      // 画布未就绪：操作者按 BPMN 读（nodeOperatorIO 已 BPMN-only，无元素时返回空）；字段权限默认可见可编辑
      readNodeOperators(defId, nodeKey)
        .then(setOperators)
        .catch(() => setOperators([]));
      const map: Record<string, PermTriple> = {};
      permFields.forEach((f) => {
        map[`${f.scope}|${f.fieldName}`] = permToTriple(2);
      });
      setPermMap(map);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeKey, defId]);

  useEffect(() => {
    if (settingKey) settingForm.setFieldsValue(settings[settingKey] || {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingKey]);

  /** 写回 extJson（合并 timeoutHours / remind 旧字段，保证引擎侧兼容） */
  const persistExt = async (nextExt: Record<string, any>) => {
    if (!nodeKey) return false;
    const extJson = JSON.stringify({
      timeoutHours: nextExt.settings?.timeout?.hours || 0,
      remind: nextExt.settings?.timeout?.remind ? 1 : 0,
      // 基本属性面板已移除「启用签章」开关：保留既有 extJson.sign，避免其它设置保存时误清空
      sign: nextExt.sign != null ? (nextExt.sign ? 1 : 0) : (ext?.sign ? 1 : 0),
      settings: nextExt.settings || {},
    });
    const modeler = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    if (!element) {
      message.error('画布未就绪，无法保存');
      return false;
    }
    try {
      // 路线 B：extJson 写 BPMN `wf:node` 扩展，由画布自动保存落库
      const cur = getWfNodeExt(element) || {};
      setWfNodeExt(modeler, element, { ...cur, extJson });
      setExt(nextExt);
      onPatch?.(nodeKey, { extJson });
      return true;
    } catch {
      message.error('保存失败');
      return false;
    }
  };

  const saveBase = async () => {
    if (!nodeKey) return;
    const v = await baseForm.validateFields();
    // 节点名称口径：必填（Antd 规则已守）、流程内唯一、最长 60 字符
    const trimmedName = String(v.nodeName ?? '').trim();
    if (trimmedName.length > 60) {
      message.warning('节点名称不能超过 60 个字符');
      return;
    }
    if ((nodes || []).some((n) => n.nodeKey !== nodeKey && String(n.nodeName ?? '').trim() === trimmedName)) {
      message.warning('节点名称在同一流程内不能重复');
      return;
    }
    setSavingBase(true);
    try {
      // 网关类型由 BPMN 元素决定，前端写入无效且会污染本地节点状态
      const gatewayNode = baseIsGateway;
      const patch: Partial<WfProcessNode> = {
        nodeName: trimmedName,
        ...(gatewayNode ? {} : { nodeType: v.nodeType }),
        signOrder: v.signOrder,
        allowReject: v.allowReject ? 1 : 0,
      };
      // 路线 B：节点名 → 画布元素 name；其余节点属性 → BPMN `wf:node` 扩展
      const modeler = getActiveModeler();
      const element = modeler?.get('elementRegistry')?.get(nodeKey);
      if (!element) {
        message.error('画布未就绪，无法保存');
        return;
      }
      if (trimmedName && element.businessObject?.name !== trimmedName) {
        modeler.get('modeling').updateProperties(element, { name: trimmedName });
      }
      const cur = getWfNodeExt(element) || {};
      setWfNodeExt(modeler, element, {
        ...cur,
        ...(gatewayNode
          ? {}
          : { nodeType: v.nodeType != null ? String(v.nodeType) : cur.nodeType }),
        signOrder: v.signOrder != null ? String(v.signOrder) : cur.signOrder,
        allowReject: String(v.allowReject ? 1 : 0),
      });
      onPatch?.(nodeKey, patch);
      const ok = await persistExt({ ...ext });
      if (!ok) return;
      // 名称可能变了：回写画布节点标签
      onSaved?.(nodeKey, trimmedName);
      message.success('节点信息已保存');
    } catch {
      message.error('保存失败');
    } finally {
      setSavingBase(false);
    }
  };

  /**
   * 操作者不再在本面板内自行编辑：统一交由 `NodeOperatorModal`（「编辑操作组」）维护，本面板只读。
   *
   * 背景：这里曾用一份扁平行表格编辑 opType/objId/bhxj/batchNo 四个标量，保存时按 **数组下标**
   * 去继承 `wf:node.operator` 里其余字段（groupName / conditionJson / canView / coadjutants /
   * levelMin / levelMax …）。一旦发生行的增删就会错位——删除中间一行会让后续行整体前移，
   * 从而静默继承上一行的组名与生效条件；新增行则因下标越界丢掉全部组级属性。
   * 改为复用同一套「操作组」实现后，写回由 NodeOperatorModal 全量覆盖（buildFinalOps），
   * 本面板只负责读取展示，从而从根上消除该隐患。
   */
  const reloadOperators = () => {
    if (!nodeKey) return;
    readNodeOperators(defId, nodeKey)
      .then(setOperators)
      .catch(() => setOperators([]));
  };

  const savePerms = async () => {
    if (!nodeKey) return;
    const modeler = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    if (!element) {
      message.error('画布未就绪，无法保存');
      return;
    }
    setSavingPerm(true);
    try {
      // 路线 B：主表 + 明细表字段权限统一写 wf:fieldPerm（scope=main / dt{idx}）；按去重后的清单写，避免重复条目
      const perms: WfFieldPerm[] = permFields.map((f) => {
        const t = permMap[`${f.scope}|${f.fieldName}`] || permToTriple(2);
        return {
          scope: f.scope,
          field: f.fieldName,
          perm: String(tripleToPerm(t)),
          // P3-5 三维度权威值随 wf:fieldPerm 一并落库（perm 仅为兼容派生列）
          visible: t.visible ? '1' : '0',
          editable: t.editable ? '1' : '0',
          required: t.required ? '1' : '0',
        };
      });
      const ext = getWfNodeExt(element) || {};
      setWfNodeExt(modeler!, element, { ...ext, fieldPerm: perms });
      message.success('字段权限已保存到流程定义');
    } catch (e: any) {
      message.error(e?.message || '保存失败');
    } finally {
      setSavingPerm(false);
    }
  };

  const activeDef = SETTING_DEFS.find((d) => d.key === settingKey);

  const isConfigured = (def: SettingDef) =>
    def.key === 'preOperate' || def.key === 'postOperate'
      ? isExtraOperateConfigured(settings[def.key])
      : isSettingConfigured(def, settings[def.key]);

  const saveSetting = async () => {
    if (!settingKey) return;
    const v = await settingForm.validateFields();
    const ok = await persistExt({ ...ext, settings: { ...settings, [settingKey]: v } });
    if (ok) {
      message.success('设置已保存');
      setSettingKey(undefined);
    }
  };

  /** 节点下拉选项（nodeMultiSelect 用）：value 用 nodeKey，label 用节点名称 */
  const nodeOptions = (nodes || [])
    .filter((n) => n.nodeKey)
    .map((n) => ({ value: n.nodeKey as string, label: n.nodeName || (n.nodeKey as string) }));

  const renderSettingField = (f: SettingField) => {
    switch (f.type) {
      case 'switch':
        return <Switch />;
      case 'number':
        return <InputNumber style={{ width: '100%' }} min={0} />;
      case 'textarea':
        return <Input.TextArea rows={3} placeholder={f.placeholder} />;
      case 'select':
        return <Select options={f.options} allowClear style={{ width: '100%' }} />;
      case 'multiSelect':
        return <Select mode="multiple" options={f.options} allowClear style={{ width: '100%' }} />;
      case 'nodeMultiSelect':
        return (
          <Select
            mode="multiple"
            options={nodeOptions}
            allowClear
            style={{ width: '100%' }}
            placeholder={f.placeholder}
            optionFilterProp="label"
            showSearch
          />
        );
      case 'nodeSelect':
        // 单选节点（如「流程异常处理 → 提交至指定节点」的目标节点）
        return (
          <Select
            options={nodeOptions}
            allowClear
            style={{ width: '100%' }}
            placeholder={f.placeholder}
            optionFilterProp="label"
            showSearch
          />
        );
      case 'radio':
        return (
          <Radio.Group>
            {f.options?.map((o) => (
              <Radio key={String(o.value)} value={o.value}>
                {o.label}
              </Radio>
            ))}
          </Radio.Group>
        );
      default:
        return <Input placeholder={f.placeholder} />;
    }
  };

  const baseTab = (
    <>
      {/*
        注意：Form 必须显式带上 `name`。
        antd 会用 `${formName}_${fieldName}` 生成控件 id；若 Form 没有 name，控件的 id 会直接取
        Form.Item 的 name（如 `id="nodeName"`）。而 HTML 规范里「带 id 的元素会成为 window 的
        命名属性」，于是 `window.nodeName` 会被该 <input> 顶替（变成一个元素对象而非 undefined）。
        react-dom 的 ChangeEventPlugin 在事件 target 不在 React 树内时会用 `window` 兜底再读
        `.nodeName.toLowerCase()`，从而抛出 TypeError —— 表现为打开弹窗时的
        `reactName.nodeName.toLowerCase is not a function`。请勿移除 `name`。
      */}
      <Form form={baseForm} layout="vertical" size="small" name="wfNodeBase">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
          {/* 显式指定非碰撞 id：防止 antd 把控件 id 生成为裸 "nodeName" 顶替 window.nodeName，
              从而触发 react-dom 的 reactName.nodeName.toLowerCase is not a function（见下方注释） */}
          <Form.Item
            name="nodeName"
            id="wfNodeBase_nodeName"
            label="节点名称"
            tooltip="同一流程内必填、唯一，最长 60 个字符"
            rules={[
              { required: true, whitespace: true, message: '请输入节点名称' },
              { max: 60, message: '节点名称不能超过 60 个字符' },
            ]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="nodeType"
            label="节点类型"
            tooltip="由 BPMN 节点元素决定，不可修改"
          >
            <Select options={NODE_TYPES} disabled />
          </Form.Item>
          <Form.Item
            name="signOrder"
            label="会签方式"
            hidden={!canSignOrder}
            tooltip="或签 / 会签 / 依次逐个处理 / 抄送；仅审批、提交节点适用"
          >
            <Select options={SIGN_ORDERS} />
          </Form.Item>
          <Form.Item
            name="allowReject"
            label="允许退回"
            valuePropName="checked"
            hidden={!canReject}
            tooltip="写入 wf:node@allowReject；按节点类型可显式覆盖"
          >
            <Switch />
          </Form.Item>
        </div>
      </Form>
      <div style={{ textAlign: 'right' }}>
        <Button type="primary" size="small" loading={savingBase} onClick={saveBase}>
          保存节点信息
        </Button>
      </div>
    </>
  );

  /** 操作者类型显示名（OP_TYPES 未覆盖的历史/字段型回退「类型N」） */
  const opTypeLabel = (t?: number) => OP_TYPES.find((o) => o.value === t)?.label ?? `类型${t}`;

  /**
   * 组级摘要：组名 / 可见性 / 生效条件由 NodeOperatorModal 统一回写到**每一行**上，
   * 故任取一行即可代表本组（与 NodeOperatorModal 打开时的还原逻辑保持一致）。
   */
  const groupMeta = useMemo(() => {
    const named = operators.find((o) => o.groupName);
    const visible = operators.find((o) => o.canView != null);
    const cj = operators.map((o) => o.conditionJson).find((c) => c);
    return {
      name: named?.groupName,
      canView: visible?.canView,
      cond: cj ? describeOperatorCondition(cj) : undefined,
    };
  }, [operators]);
  const hasCoadjutant = operators.some((o) => o.isCoadjutant === 1);

  const operatorTab = (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Space size={8} wrap>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>操作组：</span>
          <span>{groupMeta.name || <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>未命名</span>}</span>
          {groupMeta.canView != null && (
            <Tag color={groupMeta.canView === 1 ? 'blue' : 'default'}>
              {groupMeta.canView === 1 ? '表单可见' : '表单不可见'}
            </Tag>
          )}
          {hasCoadjutant && <Tag color="purple">协办 / 征询</Tag>}
        </Space>
        <Button
          type="primary"
          size="small"
          icon={<SettingOutlined />}
          disabled={!nodeKey}
          onClick={() => setOpOpen(true)}
        >
          编辑操作组
        </Button>
      </div>
      <Table
        rowKey={(r, i) => `${i}-${r.opType ?? ''}-${r.objId ?? ''}`}
        size="small"
        dataSource={operators}
        pagination={false}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: '暂无操作者，请点「编辑操作组」配置' }}
        columns={[
          {
            title: '类型',
            width: 140,
            render: (_: any, r: WfNodeOperator) => opTypeLabel(r.opType),
          },
          {
            title: '对象 / 字段',
            render: (_: any, r: WfNodeOperator) => {
              const bt = OP_PICKER_BT[r.opType ?? -1];
              // 有对应人员/组织类型的走只读名称解析（id 串 → 名称串）
              if (bt != null) return <PersonOrgValueText browserType={bt} value={r.objId} />;
              // 字段型（5/6/42/43）：objId 存的是表单字段名；无对象型（所有人 / 创建人…）显示占位
              return r.objId ? <span>字段：{r.objId}</span> : <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>—</span>;
            },
          },
          {
            title: '范围',
            width: 90,
            render: (_: any, r: WfNodeOperator) =>
              r.bhxj != null ? (
                BHXJ.find((o) => o.value === r.bhxj)?.label ?? String(r.bhxj)
              ) : (
                <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>—</span>
              ),
          },
          {
            title: '安全级别',
            width: 100,
            render: (_: any, r: WfNodeOperator) =>
              r.levelMin != null && r.levelMax != null ? (
                `${r.levelMin} - ${r.levelMax}`
              ) : (
                <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>—</span>
              ),
          },
          // 实测：创建节点「已设操作者」表格同样保留会签属性/批次列（仅添加区无对应控件），故所有节点一致展示
          {
            title: '会签',
            width: 110,
            render: (_: any, r: WfNodeOperator) =>
              r.signOrder != null ? (
                SIGN_ORDERS.find((o) => o.value === r.signOrder)?.label ?? String(r.signOrder)
              ) : (
                <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>—</span>
              ),
          },
          {
            title: '批次',
            width: 70,
            render: (_: any, r: WfNodeOperator) => r.batchNo ?? 0,
          },
        ]}
      />
      {String(node?.nodeType ?? '') !== '0' && (
        <div style={{ marginTop: 8, color: 'var(--th-text-tertiary, #999)', fontSize: 12 }}>
          生效条件：{groupMeta.cond || '未设置'}　·　组级属性（名称 / 可见性 / 生效条件 / 协办）在「编辑操作组」中统一维护，与「节点信息」共用同一实现。
        </div>
      )}
    </>
  );

  const permTab = (
    <>
      <Table
        rowKey={(r: FormFieldBrief) => `${r.scope}|${r.fieldName}`}
        size="small"
        dataSource={permFields}
        pagination={false}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: '当前流程未绑定表单或无字段' }}
        columns={[
          { title: '作用域', dataIndex: 'scope', width: 110, render: (s: string) => scopeLabel(s) },
          { title: '字段名', dataIndex: 'fieldName' },
          { title: '字段标签', dataIndex: 'fieldLabel' },
          {
            title: '显示',
            width: 70,
            align: 'center' as const,
            render: (_, r: FormFieldBrief) => {
              const t = permMap[`${r.scope}|${r.fieldName}`] || permToTriple(2);
              return (
                <Checkbox
                  checked={t.visible}
                  onChange={(e) =>
                    setPermMap((m) => ({
                      ...m,
                      [`${r.scope}|${r.fieldName}`]: { ...t, visible: e.target.checked },
                    }))
                  }
                />
              );
            },
          },
          {
            title: '可编辑',
            width: 70,
            align: 'center' as const,
            render: (_, r: FormFieldBrief) => {
              const t = permMap[`${r.scope}|${r.fieldName}`] || permToTriple(2);
              return (
                <Checkbox
                  checked={t.editable}
                  onChange={(e) =>
                    setPermMap((m) => ({
                      ...m,
                      [`${r.scope}|${r.fieldName}`]: { ...t, editable: e.target.checked },
                    }))
                  }
                />
              );
            },
          },
          {
            title: '必填',
            width: 70,
            align: 'center' as const,
            render: (_, r: FormFieldBrief) => {
              const t = permMap[`${r.scope}|${r.fieldName}`] || permToTriple(2);
              return (
                <Checkbox
                  checked={t.required}
                  onChange={(e) =>
                    setPermMap((m) => ({
                      ...m,
                      [`${r.scope}|${r.fieldName}`]: { ...t, required: e.target.checked },
                    }))
                  }
                />
              );
            },
          },
        ]}
      />
      <div style={{ marginTop: 8, textAlign: 'right' }}>
        <Button type="primary" size="small" loading={savingPerm} onClick={savePerms}>
          保存字段权限
        </Button>
      </div>
    </>
  );

  // 节点设置行项动态化：仅展示对当前节点类型有意义的设置项（按：超时仅审批/提交节点）
  const nodeType = node?.nodeType ?? 1;
  const visibleSettingDefs = SETTING_DEFS.filter((d) => {
    if (d.key === 'timeout') return nodeType === 1 || nodeType === 2;
    return true;
  });

  // 「操作菜单」独立弹窗（既有规范 形态）
  const [menuOpen, setMenuOpen] = useState(false);
  // 「节点前/后附加操作」独立弹窗（既有规范 形态）
  const [extraField, setExtraField] = useState<'preOperate' | 'postOperate' | undefined>();

  /** 把网关配置写回画布 BPMN；画布 commandStack.changed 会自动触发 saveBpmn */
  const saveGatewayConfig = () => {
    const modeler: any = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    const bo: any = element?.businessObject;
    if (!bo) {
      message.error('画布未就绪，无法保存网关配置');
      return;
    }
    const incomingCount = (bo.incoming || []).length;
    // 防止从网关 A 切到网关 B 时，用 A 的残留配置写坏 B 的下游事件
    const owner = gatewayCfgOwner.current;
    if (
      !owner ||
      owner.nodeKey !== nodeKey ||
      owner.boId !== String(bo.id || '') ||
      owner.type !== String(bo.$type || '') ||
      owner.incoming !== incomingCount
    ) {
      setGatewayKind('');
      setGatewayIsJoin(false);
      setGatewayCfg({ activation: '', events: [], mergeType: 0, passNum: 0 });
      gatewayCfgOwner.current = null;
      message.error('网关配置尚未就绪，请重新选择该节点');
      return;
    }
    const moddle: any = modeler.get('moddle');
    const modeling: any = modeler.get('modeling');
    const isComplex = String(bo.$type || '').includes('ComplexGateway');
    const isEventBased = String(bo.$type || '').includes('EventBasedGateway');
    const isParallelJoin = String(bo.$type || '').includes('ParallelGateway') && incomingCount > 1;
    if (!isComplex && !isEventBased && !isParallelJoin) {
      message.info('当前网关类型无需专用配置');
      return;
    }

    if (isParallelJoin) {
      const mergeType = Number(gatewayCfg.mergeType || 0);
      const passNum = Number(gatewayCfg.passNum || 0);
      if (mergeType !== 0 && mergeType !== 3 && mergeType !== 5) {
        message.warning('仅支持“一般”“通过分支数合并”“比例合并”');
        return;
      }
      if (mergeType === 3 && (!Number.isInteger(passNum) || passNum < 1 || passNum > incomingCount)) {
        message.warning(`通过分支数必须是 1-${incomingCount} 的整数`);
        return;
      }
      if (mergeType === 5 && (!Number.isInteger(passNum) || passNum < 1 || passNum > 100)) {
        message.warning('通过比例必须是 1-100 的整数');
        return;
      }
      const cur = getWfNodeExt(element) || {};
      setWfNodeExt(modeler, element, {
        ...cur,
        mergeType: String(mergeType),
        passNum: String(mergeType === 3 ? passNum : 0),
      });
    }

    if (isComplex) {
      const body = gatewayCfg.activation.trim();
      modeling.updateProperties(element, {
        activationCondition: body ? moddle.create('bpmn:Expression', { body }) : undefined,
      });
    }

    if (isEventBased) {
      if (gatewayCfg.events.length === 0) {
        message.warning('当前网关没有已识别的下游中间捕获事件，请先在画布上追加并连线');
        return;
      }
      const registry: any = modeler.get('elementRegistry');
      const rootElement: any = modeler.get('canvas').getRootElement();
      const rootBo: any = rootElement?.businessObject;
      const allowedIds = new Set(
        (bo.outgoing || [])
          .map((f: any) => String(f?.targetRef?.id || ''))
          .filter(Boolean),
      );
      let hit = 0;
      let skipped = 0;
      gatewayCfg.events.forEach((ev) => {
        if (!allowedIds.has(ev.id)) {
          skipped++;
          return;
        }
        // 无法识别的事件定义保持原样，绝不写空数组清掉原有配置
        if (ev.type.startsWith('bpmn:')) {
          skipped++;
          return;
        }
        const catchElement = registry.get(ev.id);
        if (!catchElement) {
          skipped++;
          return;
        }
        let def: any = null;
        if (ev.type === 'Timer') {
          def = moddle.create('bpmn:TimerEventDefinition');
          def[ev.timerKind || 'timeDuration'] = moddle.create('bpmn:Expression', {
            body: ev.timerValue || '',
          });
        } else if (ev.type === 'Message' || ev.type === 'Signal') {
          const isMessage = ev.type === 'Message';
          const typeName = isMessage ? 'bpmn:Message' : 'bpmn:Signal';
          const name = ev.refName || (isMessage ? '消息' : '信号');
          const refId = `${isMessage ? 'Message' : 'Signal'}_${ev.id}`;
          let ref = (rootBo?.rootElements || []).find(
            (x: any) => x.id === refId || (x.$type === typeName && x.name === name),
          );
          if (!ref && rootBo) {
            ref = moddle.create(typeName, { id: refId, name });
            modeling.updateModdleProperties(rootElement, rootBo, {
              rootElements: [...(rootBo.rootElements || []), ref],
            });
          } else if (ref && ref.name !== name) {
            modeling.updateModdleProperties(rootElement, ref, { name });
          }
          def = moddle.create(isMessage ? 'bpmn:MessageEventDefinition' : 'bpmn:SignalEventDefinition');
          if (isMessage) def.messageRef = ref;
          else def.signalRef = ref;
        } else if (ev.type === 'None') {
          def = null;
        }
        if (def) {
          modeling.updateProperties(catchElement, { eventDefinitions: [def] });
        } else if (ev.type === 'None') {
          modeling.updateProperties(catchElement, { eventDefinitions: [] });
        } else {
          skipped++;
          return;
        }
        hit++;
      });
      if (hit === 0) {
        message.error('未找到可写的下游事件，配置未保存');
        return;
      }
      if (skipped > 0) {
        message.warning(`${skipped} 个事件不属于当前网关或类型暂不支持，已保留原定义`);
      }
    }
    message.success('网关配置已保存');
  };

  const gatewayTypeName: Record<string, string> = {
    'bpmn:ExclusiveGateway': '排他网关',
    'bpmn:ParallelGateway': '并行网关',
    'bpmn:InclusiveGateway': '包容网关',
    'bpmn:EventBasedGateway': '事件网关',
    'bpmn:ComplexGateway': '复杂网关',
  };

  const gatewayTip = gatewayKind.includes('ExclusiveGateway')
    ? '排他网关按出口条件选择唯一分支；条件都不成立时走默认出口。分支条件与默认出口请在「出口信息」里配置。'
    : gatewayKind.includes('InclusiveGateway')
      ? '包容网关会让所有满足条件的出口同时执行；条件都不成立时走默认出口。请在「出口信息」里配置。'
      : gatewayKind.includes('ParallelGateway')
        ? '并行网关所有出口同时执行，入口等待所有到达分支；不需要配置条件。请检查分叉/汇聚是否成对。'
        : gatewayKind.includes('EventBasedGateway')
          ? '事件网关由下游中间捕获事件（定时器/消息/信号）触发；请在下方配置事件类型，并在画布上追加对应事件。'
          : gatewayKind.includes('ComplexGateway')
            ? '复杂网关的 activationCondition 当前 Flowable 不消费，仅作 BPMN 扩展记录；如需复杂汇聚请改用排他/包容网关组合。'
            : '任务节点配置（操作者/操作菜单/前后附加操作等）对网关无效；请在「出口信息」配置分支。';

  const gatewayTab = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Alert type="info" showIcon message="网关由引擎自动流转" description={gatewayTip} />
      <div style={{ fontSize: 12 }}>
        网关类型：<Tag color="blue">{gatewayTypeName[gatewayKind] || gatewayKind || '网关'}</Tag>
      </div>

      {gatewayIsJoin ? (
        <div>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 8 }}
            message="并行汇聚配置"
            description="支持“通过分支数合并”和“比例合并”；指定通过分支暂未实现。"
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div>
              <div style={{ fontSize: 12, marginBottom: 4 }}>节点属性（分叉合并）</div>
              <Select
                size="small"
                style={{ width: '100%' }}
                value={gatewayCfg.mergeType}
                options={MERGE_TYPES.map((o) => ({
                  ...o,
                  disabled: ![0, 3, 5].includes(Number(o.value)),
                }))}
                onChange={(value) => {
                  setGatewayCfg((s) => ({ ...s, mergeType: Number(value || 0) }));
                  setGatewayDirty(true);
                }}
              />
            </div>
            {Number(gatewayCfg.mergeType) === 3 ? (
              <div>
                <div style={{ fontSize: 12, marginBottom: 4 }}>
                  通过分支数（1-{gatewayCfgOwner.current?.incoming || 1}）
                </div>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={1}
                  max={gatewayCfgOwner.current?.incoming || 99}
                  value={gatewayCfg.passNum}
                  onChange={(value) => {
                    setGatewayCfg((s) => ({ ...s, passNum: Number(value || 0) }));
                    setGatewayDirty(true);
                  }}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {gatewayKind.includes('ComplexGateway') ? (
        <div>
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 8 }}
            message="当前 Flowable 不消费 activationCondition"
            description="该表达式仅写入 BPMN 作为扩展记录，不影响路由；如需复杂汇聚，请改用排他/包容网关组合或二开引擎。"
          />
          <div style={{ fontSize: 12, marginBottom: 4 }}>激活条件（activationCondition，UEL 表达式）</div>
          <Input.TextArea
            size="small"
            rows={3}
            value={gatewayCfg.activation}
            placeholder="${amount > 1000}"
            onChange={(e) => {
              setGatewayCfg((s) => ({ ...s, activation: e.target.value }));
              setGatewayDirty(true);
            }}
          />
          <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12, marginTop: 4 }}>
            留空表示不写入该属性；写入后也不会影响 Flowable 的路由判断。
          </div>
        </div>
      ) : null}

      {gatewayKind.includes('EventBasedGateway') ? (
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}>下游中间捕获事件</div>
          {gatewayCfg.events.length === 0 ? (
            <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12 }}>
              该事件网关后面没有中间捕获事件，请先在画布上追加中间捕获事件并连线。
            </div>
          ) : (
            gatewayCfg.events.map((ev, idx) => (
              <div
                key={ev.id}
                style={{
                  border: '1px solid var(--th-border, #f0f0f0)',
                  borderRadius: 4,
                  padding: 8,
                  marginBottom: 6,
                }}
              >
                <div style={{ fontSize: 12, marginBottom: 6 }}>分支 {idx + 1}：{ev.name}</div>
                <Space size={4} wrap>
                  <Select
                    size="small"
                    style={{ width: 110 }}
                    value={ev.type}
                    options={[
                      { label: '不设置', value: 'None' },
                      { label: '定时器', value: 'Timer' },
                      { label: '消息', value: 'Message' },
                      { label: '信号', value: 'Signal' },
                    ]}
                    onChange={(type) => {
                      setGatewayCfg((s) => ({
                        ...s,
                        events: s.events.map((x, i) => (i === idx ? { ...x, type } : x)),
                      }));
                      setGatewayDirty(true);
                    }}
                  />
                  {ev.type === 'Timer' ? (
                    <>
                      <Select
                        size="small"
                        style={{ width: 100 }}
                        value={ev.timerKind}
                        options={[
                          { label: '持续时间', value: 'timeDuration' },
                          { label: '指定日期', value: 'timeDate' },
                          { label: '周期', value: 'timeCycle' },
                        ]}
                        onChange={(timerKind) => {
                          setGatewayCfg((s) => ({
                            ...s,
                            events: s.events.map((x, i) => (i === idx ? { ...x, timerKind } : x)),
                          }));
                          setGatewayDirty(true);
                        }}
                      />
                      <Input
                        size="small"
                        style={{ width: 150 }}
                        value={ev.timerValue}
                        placeholder="P1D / 2026-12-31T00:00:00"
                        onChange={(e) => {
                          setGatewayCfg((s) => ({
                            ...s,
                            events: s.events.map((x, i) =>
                              i === idx ? { ...x, timerValue: e.target.value } : x,
                            ),
                          }));
                          setGatewayDirty(true);
                        }}
                      />
                    </>
                  ) : null}
                  {ev.type === 'Message' || ev.type === 'Signal' ? (
                    <Input
                      size="small"
                      style={{ width: 170 }}
                      value={ev.refName}
                      placeholder={ev.type === 'Message' ? '消息名称' : '信号名称'}
                      onChange={(e) => {
                        setGatewayCfg((s) => ({
                          ...s,
                          events: s.events.map((x, i) =>
                            i === idx ? { ...x, refName: e.target.value } : x,
                          ),
                        }));
                        setGatewayDirty(true);
                      }}
                    />
                  ) : null}
                </Space>
              </div>
            ))
          )}
        </div>
      ) : null}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button type="primary" size="small" onClick={saveGatewayConfig}>
          保存网关配置
        </Button>
        {gatewayDirty ? (
          <span style={{ color: 'var(--th-warning, #faad14)', fontSize: 12 }}>有未保存修改</span>
        ) : null}
      </div>
    </div>
  );

  const settingsTab = (
    <>
      {nodeType === 3 ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 8 }}
          message="结束（归档）节点只用于触发流程归档"
          description={
            <>
              引擎不会为结束事件生成任务，因此下面<strong>除「标题显示设置」外的设置项都不会被执行</strong>
              （操作菜单 / 前后附加操作 / 签字意见 / 子流程 / 异常处理等仅在真实待办节点上生效）。
              归档人请在「操作者」页签配置（默认解析规则见操作者说明）。此处保留既有配置仅为兼容，
              不会影响流程运行。
            </>
          }
        />
      ) : null}
      <div style={{ border: '1px solid var(--th-border, #f0f0f0)', borderRadius: 6, overflow: 'hidden' }}>
        <div style={ROW_STYLE}>
          <span>表单布局设计</span>
          <Space size={4}>
            {settings.formContent?.mode ? (
              <Tag color="success" style={{ marginInlineEnd: 0 }}>
                已设置 ·{' '}
                {FORM_CONTENT_OPTIONS.find((o) => o.value === settings.formContent?.mode)?.label ||
                  String(settings.formContent?.mode)}
              </Tag>
            ) : (
              <Tag style={{ marginInlineEnd: 0, color: 'var(--th-text-quaternary, #bbb)' }}>未设置</Tag>
            )}
            <Button
              type="link"
              size="small"
              disabled={!formId || !nodeKey}
              onClick={() => {
                if (!nodeKey) return;
                // 与「节点信息 → 设计」同一入口：先选显示模式，再进入 Excel 布局设计器
                if (onDesignFormContent && node) onDesignFormContent(node);
                else onOpenLayout?.(nodeKey);
              }}
            >
              设计
            </Button>
          </Space>
        </div>
        {visibleSettingDefs.map((d) => (
          <div key={d.key} style={ROW_STYLE}>
            <span>{d.label}</span>
            <Space size={4}>
              <Button
                type="text"
                size="small"
                icon={<SettingOutlined />}
                // 操作菜单、前后附加操作走 既有规范 形态的独立弹窗，其余沿用通用表单弹窗
                onClick={() => {
                  if (d.key === 'operateMenu') setMenuOpen(true);
                  else if (d.key === 'preOperate' || d.key === 'postOperate') setExtraField(d.key);
                  else setSettingKey(d.key);
                }}
              />
              {isConfigured(d) ? (
                <Tag color="success" style={{ marginInlineEnd: 0 }}>
                  已设置{settingConfiguredCount(d, settings[d.key]) > 1
                    ? ` · ${settingConfiguredCount(d, settings[d.key])} 项`
                    : ''}
                </Tag>
              ) : (
                <Tag style={{ marginInlineEnd: 0, color: 'var(--th-text-quaternary, #bbb)' }}>未设置</Tag>
              )}
            </Space>
          </div>
        ))}
      </div>
      <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12, marginTop: 6 }}>
        设置项即时写入节点扩展属性（extJson.settings），点击齿轮图标配置。
        {!formId ? ' 该流程尚未绑定表单，无法设计表单布局。' : formName ? ` 当前绑定表单：${formName}。` : ''}
      </div>
    </>
  );

  // 网关（nodeType=7）由引擎自动流转，不生成任务：运行期不读操作者/节点设置，
  // 设计期校验也跳过。这里把这两个页签置灰，避免用户做无效配置。
  const isGateway = Number(node?.nodeType) === 7;
  const effectiveTab =
    isGateway && (activeTab === 'operator' || activeTab === 'settings' || activeTab === 'layout')
      ? 'base'
      : !isGateway && activeTab === 'gateway'
        ? 'base'
        : activeTab === 'layout'
          ? 'settings'
          : activeTab;

  return (
    <>
      <Tabs
        size="small"
        activeKey={effectiveTab}
        onChange={onTabChange}
        items={[
          { key: 'base', label: '基本属性', children: baseTab },
          { key: 'operator', label: '操作者', children: operatorTab, disabled: isGateway },
          // 「字段权限」页签先隐藏不展示（2026-10-10）：布局设计器已是字段权限唯一控制入口，
          // 布局保存会自动把 fieldAttr 全量联动到 BPMN wf:fieldPerm（见 WorkflowDesign#syncLayoutRequiredToBpmn）；
          // 此页签若保留，用户在此的修改会被下一次布局保存覆盖（互相打架）。
          // permTab / savePerms / permMap 相关代码保留，便于后续恢复。
          { key: 'settings', label: '节点设置', children: settingsTab, disabled: isGateway },
          ...(isGateway ? [{ key: 'gateway', label: '网关配置', children: gatewayTab }] : []),
        ]}
      />

      <Modal
        title={activeDef && node ? `${activeDef.label}（${node.nodeName}）` : ''}
        open={!!settingKey}
        onCancel={() => setSettingKey(undefined)}
        onOk={saveSetting}
        destroyOnHidden
        width={440}
      >
        {/* 同上：必须带 name，否则字段 id 会污染 window 的命名属性 */}
        {activeDef && (
          <Form form={settingForm} layout="vertical" name="wfNodeSetting">
            {activeDef.fields.map((f) => (
              <Form.Item
                key={f.name}
                name={f.name}
                label={f.label}
                valuePropName={f.type === 'switch' ? 'checked' : undefined}
              >
                {renderSettingField(f)}
              </Form.Item>
            ))}
          </Form>
        )}
      </Modal>

      {/* 操作者：与「节点信息」列表共用同一个 NodeOperatorModal（操作组形态），避免两套实现漂移 */}
      <NodeOperatorModal
        open={opOpen}
        nodeKey={nodeKey}
        nodeName={node?.nodeName}
        nodeType={node?.nodeType}
        onSaved={() => {
          setOpOpen(false);
          // 弹窗内已全量覆盖写回 BPMN 扩展，这里按单一事实源重读，确保面板与画布一致
          reloadOperators();
        }}
        onClose={() => setOpOpen(false)}
      />

      <NodeOperateMenuModal
        open={menuOpen}
        defId={defId}
        node={node}
        onClose={() => setMenuOpen(false)}
        onSaved={(nk, extJson) => {
          try {
            setExt(JSON.parse(extJson));
          } catch {
            /* 解析失败保持原状态，父级刷新时会重新解析 */
          }
          onPatch?.(nk, { extJson });
        }}
      />

      <NodeExtraOperateModal
        open={extraField != null}
        field={extraField ?? 'preOperate'}
        defId={defId}
        node={node}
        formFields={formFields}
        formBound={!!formId}
        formName={formName}
        onClose={() => setExtraField(undefined)}
        onSaved={(nk, extJson) => {
          try {
            setExt(JSON.parse(extJson));
          } catch {
            /* 解析失败保持原状态，父级刷新时会重新解析 */
          }
          onPatch?.(nk, { extJson });
        }}
      />
    </>
  );
};

export default NodeDetail;
