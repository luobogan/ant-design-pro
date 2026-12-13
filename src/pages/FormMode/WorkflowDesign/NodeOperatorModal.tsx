import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  message,
} from 'antd';
import { DeleteOutlined, LinkOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { WfNodeOperator } from '@/services/workflow';
import { PersonOrgField } from '@/components/FormMode/PersonOrgPicker';
import { fetchUserNames, loadPersonOrgData } from '@/components/FormMode/personOrg';
import * as matrixSvc from '@/pages/System/Matrix/service';
import type { WfMatrixField } from '@/pages/System/Matrix/service';
import { BHXJ, SIGN_ORDERS } from './wfDict';
import { getActiveModeler } from './bpmnModelerHolder';
import { getWfNodeExt, setWfNodeExt, WfOperator } from './bpmnExtension';

export interface NodeOperatorModalProps {
  open: boolean;
  /** 目标节点 key（bpmn-js 元素 id，即 wf_process_node.node_key） */
  nodeKey?: string;
  nodeName?: string;
  /** 节点类型：0=创建/申请节点。E9 语义下创建节点只开放 6 类静态操作者，隐藏会签/批次/条件 */
  nodeType?: number | string;
  /** 草稿行初始化操作者（草稿行尚无 BPMN 元素，走本地 operators）；真实节点传 undefined 改读 BPMN 扩展 */
  initialOperators?: WfNodeOperator[];
  /** 保存成功后回调，供列表就地更新（写入 BPMN 扩展后触发画布自动保存） */
  onSaved?: (nodeKey: string, ops: WfNodeOperator[]) => void;
  /** 草稿模式：不落扩展，仅通过 onSaved 回传，供列表本地暂存 */
  draftMode?: boolean;
  onClose: () => void;
}

/**
 * 节点操作者编辑弹窗 —— 按的「添加操作组」交互（既有规范 风格）。
 *
 * 路线 B：直接读写 BPMN 元素的 `wf:` 扩展（getWfNodeExt/setWfNodeExt），
 * 不再调用 wf_node_operator 细粒度接口。保存即覆盖该节点扩展里的全部操作者；
 * 画布自动保存（commandStack.changed）会把扩展随 BPMN 落库并由 saveBpmn 回写 wf_*（过渡期）。
 * 「同步到其它节点」亦改为直接写目标节点的 BPMN 扩展。
 *
 * · 操作组名称（必填）：一组操作者的标识。除借用 condition_json 外，新增的 group_name 列直存，便于查询/展示。
 * · 操作组可见性 canView：表单填写人是否能看到该操作组（1可见 0不可见）。
 * · 类型单选（指定人/指定部门/指定分部/指定角色/指定岗位/所有人/创建人本人/创建人上级/本部门）。
 * · 生效条件升级：AND/OR + 可视化规则（字段/运算符/值），并生成中文描述；旧版纯文本条件降级展示。
 * · 协办/征询意见人：勾选后本组操作者作为非阻塞知会对象（生成协办待办，不门禁流转）。
 */

/** 条件规则：字段 + 运算符 + 值（可视化条件，按条件设置） */
interface CondRule {
  field: string;
  op: 'eq' | 'ne' | 'gt' | 'lt' | 'in' | 'contains';
  value: string;
}
const COND_OP_LABELS: Record<CondRule['op'], string> = {
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  lt: '小于',
  in: '属于',
  contains: '包含',
};

const COND_OP_OPTIONS = (Object.keys(COND_OP_LABELS) as CondRule['op'][]).map((k) => ({
  value: k,
  label: COND_OP_LABELS[k],
}));

/** 解析 condition_json：新结构 {name, logic, rules} 或旧结构 {name, expr} */
const parseCondMeta = (
  cj?: string | null,
): { name?: string; logic?: 'AND' | 'OR'; rules?: CondRule[]; expr?: string } => {
  if (!cj) return {};
  try {
    const o = JSON.parse(cj);
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      return {
        name: typeof o.name === 'string' ? o.name : undefined,
        logic: o.logic === 'OR' ? 'OR' : 'AND',
        rules: Array.isArray(o.rules) ? (o.rules as CondRule[]) : undefined,
        expr: typeof o.expr === 'string' ? o.expr : undefined,
      };
    }
  } catch {
    /* 旧数据是纯文本条件，按 expr 处理 */
  }
  return { expr: cj };
};

const buildCondJson = (meta: {
  name?: string;
  logic?: 'AND' | 'OR';
  rules?: CondRule[];
  expr?: string;
}): string | undefined => {
  const out: Record<string, unknown> = {};
  if (meta.name) out.name = meta.name;
  out.logic = meta.logic === 'OR' ? 'OR' : 'AND';
  if (meta.rules && meta.rules.length) out.rules = meta.rules;
  if (meta.expr) out.expr = meta.expr;
  return Object.keys(out).length ? JSON.stringify(out) : undefined;
};

/** 条件中文描述 */
const condDesc = (logic?: 'AND' | 'OR', rules?: CondRule[], expr?: string): string => {
  if (rules && rules.length) {
    const parts = rules.map((r) => `${r.field || '字段'} ${COND_OP_LABELS[r.op]} ${r.value || ''}`);
    return (logic === 'OR' ? '满足任一：' : '满足全部：') + parts.join(logic === 'OR' ? ' 或 ' : ' 且 ');
  }
  if (expr) return `始终生效（历史条件：${expr}）`;
  return '始终生效（无生效条件）';
};

/**
 * 对外暴露：把一行操作者的 `conditionJson` 渲染为中文描述。
 *
 * 供画布侧（NodeDetail 操作者摘要）等其它面板复用，避免出现第二份条件渲染实现。
 */
export const describeOperatorCondition = (cj?: string | null): string => {
  const meta = parseCondMeta(cj);
  return condDesc(meta.logic, meta.rules, meta.expr);
};

type OpKind =
  | 'user'
  | 'dept'
  | 'branch'
  | 'role'
  | 'post'
  | 'all'
  | 'creator'
  | 'creatorLeader'
  | 'selfDept';

/** 类型单选项（前 6 项按截图，后 3 项为引擎已支持的无对象类型） */
const KIND_OPTIONS: { value: OpKind; label: string }[] = [
  { value: 'user', label: '指定人' },
  { value: 'dept', label: '指定部门' },
  { value: 'branch', label: '指定分部' },
  { value: 'role', label: '指定角色' },
  { value: 'post', label: '指定岗位' },
  { value: 'all', label: '所有人' },
  { value: 'creator', label: '创建人本人' },
  { value: 'creatorLeader', label: '创建人上级' },
  { value: 'selfDept', label: '本部门' },
];

/** 类型 → wf_node_operator.op_type（按 OperatorDBType） */
const KIND_OP: Record<OpKind, number> = {
  user: 3,
  dept: 1,
  branch: 30, // E9 对齐：指定分部为独立 opType=30（blade_dept.subcompany_id）
  role: 2,
  post: 58,
  all: 4,
  creator: 17,
  creatorLeader: 18,
  selfDept: 19,
};

/** 已有记录的类型展示名（含历史数据/字段型） */
const TYPE_LABELS: Record<number, string> = {
  3: '指定人',
  1: '指定部门',
  30: '指定分部',
  2: '指定角色',
  58: '指定岗位',
  4: '所有人',
  17: '创建人本人',
  18: '创建人上级',
  19: '本部门',
  40: '本人',
  41: '上级',
  5: '字段-人员',
  6: '字段-人员上级',
  42: '字段-部门',
  43: '字段-角色',
  99: '组织矩阵',
};

/** 矩阵条件来源（按后端 WfOperatorResolver.resolveConditionValue 的 wfField 语义） */
type CondSource = 'form' | 'creatorDept' | 'creatorDivision' | 'fixedDept' | 'fixedBranch';
const COND_SOURCE_OPTIONS: { value: CondSource; label: string }[] = [
  { value: 'form', label: '表单字段' },
  { value: 'creatorDept', label: '创建人部门' },
  { value: 'creatorDivision', label: '创建人分部' },
  { value: 'fixedDept', label: '指定部门' },
  { value: 'fixedBranch', label: '指定分部' },
];
/** 矩阵条件范围（按后端 bhxj / 既有规范 workflow_matrixdetail.WORKFLOW_BHXJ） */
const MATRIX_SCOPE_OPTIONS = [
  { value: 0, label: '本部' },
  { value: 1, label: '含下级' },
  { value: 2, label: '含上级' },
  { value: 3, label: '逐级向上' },
];
interface MatrixCondRow {
  condField: string;
  source: CondSource;
  formField?: string;
  fixedId?: string;
  bhxj?: number;
}
/** 落 BPMN 的 matrixJson 结构（与后端 WfOperatorResolver.MatrixCfg 按） */
interface MatrixCfgJson {
  matrixId: string;
  valueField: string;
  conditions: { condField: string; wfField: string; objId?: string; bhxj?: number }[];
}
const condRowToCond = (r: MatrixCondRow): { condField: string; wfField: string; objId?: string; bhxj?: number } => {
  // 编码按：-12 创建人部门 / -13 创建人分部 / -2 指定部门 / -1 指定分部
  switch (r.source) {
    case 'creatorDept':
      return { condField: r.condField, wfField: '-12', bhxj: r.bhxj ?? 0 };
    case 'creatorDivision':
      return { condField: r.condField, wfField: '-13', bhxj: r.bhxj ?? 0 };
    case 'fixedDept':
      return { condField: r.condField, wfField: '-2', objId: r.fixedId || '', bhxj: r.bhxj ?? 0 };
    case 'fixedBranch':
      return { condField: r.condField, wfField: '-1', objId: r.fixedId || '', bhxj: r.bhxj ?? 0 };
    default:
      return { condField: r.condField, wfField: (r.formField || '').trim(), bhxj: r.bhxj ?? 0 };
  }
};
const parseMatrixCfg = (json?: string | null): MatrixCfgJson | null => {
  if (!json) return null;
  try {
    const o = JSON.parse(json);
    if (o && o.matrixId) return o as MatrixCfgJson;
  } catch {
    /* ignore */
  }
  return null;
};
/** wfField 反查为可读来源（供列表摘要） */
const wfFieldLabel = (wf: string): string => {
  switch (wf) {
    case '-12':
      return '创建人部门';
    case '-13':
      return '创建人分部';
    case '-1':
      return '指定部门';
    case '-2':
      return '指定分部';
    default:
      return wf ? `表单.${wf}` : '未映射';
  }
};

/** BPMN 扩展里的字符串型操作者 → 表单用的混合类型（WfNodeOperator） */
const fromExt = (o: WfOperator): WfNodeOperator => ({
  groupNo: o.groupNo != null ? Number(o.groupNo) : undefined,
  opType: o.opType != null ? Number(o.opType) : undefined,
  objId: o.objId,
  bhxj: o.bhxj != null ? Number(o.bhxj) : undefined,
  levelMin: o.levelMin != null ? Number(o.levelMin) : undefined,
  levelMax: o.levelMax != null ? Number(o.levelMax) : undefined,
  signOrder: o.signOrder != null ? Number(o.signOrder) : undefined,
  batchNo: o.batchNo != null ? Number(o.batchNo) : undefined,
  groupName: o.groupName,
  canView: o.canView != null ? Number(o.canView) : undefined,
  conditionJson: o.conditionJson,
  isCoadjutant: o.isCoadjutant != null ? Number(o.isCoadjutant) : undefined,
  coadjutants: o.coadjutants,
  isPending: o.isPending != null ? Number(o.isPending) : undefined,
  isModify: o.isModify != null ? Number(o.isModify) : undefined,
  signType: o.signType != null ? Number(o.signType) : undefined,
  matrixJson: o.matrixJson,
});

/** 表单用的 WfNodeOperator → BPMN 扩展里的字符串型操作者 */
const toExt = (o: WfNodeOperator): WfOperator => ({
  groupNo: o.groupNo != null ? String(o.groupNo) : undefined,
  opType: o.opType != null ? String(o.opType) : undefined,
  objId: o.objId,
  bhxj: o.bhxj != null ? String(o.bhxj) : undefined,
  levelMin: o.levelMin != null ? String(o.levelMin) : undefined,
  levelMax: o.levelMax != null ? String(o.levelMax) : undefined,
  signOrder: o.signOrder != null ? String(o.signOrder) : undefined,
  batchNo: o.batchNo != null ? String(o.batchNo) : undefined,
  signSortValue: o.signSortValue || undefined,
  groupName: o.groupName,
  canView: o.canView != null ? String(o.canView) : undefined,
  conditionJson: o.conditionJson,
  isCoadjutant: o.isCoadjutant != null ? String(o.isCoadjutant) : undefined,
  coadjutants: o.coadjutants,
  isPending: o.isPending != null ? String(o.isPending) : undefined,
  isModify: o.isModify != null ? String(o.isModify) : undefined,
  signType: o.signType != null ? String(o.signType) : undefined,
  matrixJson: o.matrixJson,
});

const NodeOperatorModal: React.FC<NodeOperatorModalProps> = ({
  open,
  nodeKey,
  nodeName,
  nodeType,
  initialOperators,
  draftMode,
  onSaved,
  onClose,
}) => {
  // E9 对齐：创建节点(nodeType=0)只开放 6 类静态操作者，隐藏会签/批次/条件/协办
  const isCreateNode = String(nodeType ?? '') === '0';
  const operatorKinds = isCreateNode
    ? KIND_OPTIONS.filter((k) => ['user', 'dept', 'branch', 'role', 'post', 'all'].includes(k.value))
    : KIND_OPTIONS;
  const [ops, setOps] = useState<WfNodeOperator[]>([]);
  const [saving, setSaving] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  /**
   * 多组（E9 对齐，A 档）：一个节点可配多组操作者，每组独立维护名称/可见性/条件/协办，
   * 运行期 WfOperatorResolver 仍拍平为办理人集合（引擎零改动）。
   * 当前编辑的组由 activeGroupNo 标识；下方单例 state 表示「当前组」的配置。
   * 存量数据 groupNo 全为 1，打开时默认落在最小组号，行为与旧版一致。
   */
  const [activeGroupNo, setActiveGroupNo] = useState<number>(1);
  /** 操作组模板（localStorage，不跨设备）；存当前组的行配置 */
  const [templateNames, setTemplateNames] = useState<string[]>(() => {
    try {
      return Object.keys(JSON.parse(localStorage.getItem('wf_operator_group_templates') || '{}'));
    } catch {
      return [];
    }
  });

  // ── 添加表单（既有规范「添加操作组」上半区） ──────────────────────────
  const [groupName, setGroupName] = useState('');
  const [canView, setCanView] = useState(1);
  const [kind, setKind] = useState<OpKind>('dept');
  const [objId, setObjId] = useState<string | undefined>();
  const [bhxj, setBhxj] = useState(0); // 0本部 1含下级 2含上级 3逐级向上
  const [levelMin, setLevelMin] = useState<number | undefined>(0);
  const [levelMax, setLevelMax] = useState<number | undefined>(100);
  const [signOrder, setSignOrder] = useState(0);
  const [batchNo, setBatchNo] = useState(0);
  /** E9 签字顺序值（0–999.99）：依次审批时按此值升序派单；留空=不参与排序 */
  const [signSortValue, setSignSortValue] = useState<string | undefined>();

  // ── 生效条件（可视化 AND/OR + 规则） ───────────────────────
  const [condLogic, setCondLogic] = useState<'AND' | 'OR'>('AND');
  const [rules, setRules] = useState<CondRule[]>([]);
  const [legacyExpr, setLegacyExpr] = useState<string | undefined>();

  // ── 协办 / 征询意见人（组级开关） ─────────────────────────
  const [isCoadjutant, setIsCoadjutant] = useState(false);
  const [coadjutants, setCoadjutants] = useState<string | undefined>();
  const [isPending, setIsPending] = useState(0);
  const [isModify, setIsModify] = useState(0);
  const [signType, setSignType] = useState<number | undefined>();

  // ── 组织矩阵（opType=99）配置 ──────────────────────────
  const [matrixOptions, setMatrixOptions] = useState<{ value: string; label: string }[]>([]);
  const [matrixNameMap, setMatrixNameMap] = useState<Record<string, string>>({});
  const [matrixFields, setMatrixFields] = useState<WfMatrixField[]>([]);
  const [selMatrixId, setSelMatrixId] = useState<string | undefined>();
  const [valueField, setValueField] = useState<string | undefined>();
  const [condRows, setCondRows] = useState<MatrixCondRow[]>([]);

  // ── 名称解析字典（id → 显示名，来自统一数据层） ─────────────────
  const [userMap, setUserMap] = useState<Record<string, string>>({});
  /** 渲染时未命中的人员 id：下一轮 effect 统一精确查（/user/detail） */
  const missedUserIds = useRef<Set<string>>(new Set());
  const [deptMap, setDeptMap] = useState<Record<string, string>>({});
  const [roleMap, setRoleMap] = useState<Record<string, string>>({});
  const [postMap, setPostMap] = useState<Record<string, string>>({});
  const [dictLoaded, setDictLoaded] = useState(false);

  // ── 同步到其它节点 ─────────────────────────────────────
  const [syncOpen, setSyncOpen] = useState(false);
  const [nodeOptions, setNodeOptions] = useState<{ value: string; label: string }[]>([]);
  const [targetKeys, setTargetKeys] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);

  // 从 BPMN 扩展读取该节点已有操作者（草稿行用 initialOperators）
  useEffect(() => {
    if (!open) return;
    const list: WfNodeOperator[] = initialOperators
      ? initialOperators.map((o) => ({ ...o }))
      : (() => {
          const modeler = getActiveModeler();
          const element = nodeKey ? modeler?.get('elementRegistry')?.get(nodeKey) : undefined;
          return element ? (getWfNodeExt(element)?.operator || []).map(fromExt) : [];
        })();
    setOps(list);
    setSelectedKeys([]);
    // 还原组织矩阵配置（若已有 opType=99 行），保证重开可继续编辑
    const cfg = parseMatrixCfg(list.find((o) => o.opType === 99)?.matrixJson);
    if (cfg) {
      setSelMatrixId(cfg.matrixId);
      setValueField(cfg.valueField);
      setCondRows(
        (cfg.conditions || []).map((c) => {
          // 编码按：-12 创建人部门 / -13 创建人分部 / -2 指定部门 / -1 指定分部
          let source: CondSource = 'form';
          if (c.wfField === '-12') source = 'creatorDept';
          else if (c.wfField === '-13') source = 'creatorDivision';
          else if (c.wfField === '-1') source = 'fixedBranch';
          else if (c.wfField === '-2') source = 'fixedDept';
          return {
            condField: c.condField,
            source,
            formField: source === 'form' ? c.wfField : undefined,
            fixedId: source === 'fixedDept' || source === 'fixedBranch' ? c.objId : undefined,
            bhxj: c.bhxj ?? 0,
          };
        }),
      );
      matrixSvc.fields(cfg.matrixId).then((fr: any) => {
        setMatrixFields(Array.isArray(fr?.data) ? fr.data : []);
      }).catch(() => {});
    } else {
      setSelMatrixId(undefined);
      setValueField(undefined);
      setCondRows([]);
      setMatrixFields([]);
    }
    // 多组：打开时默认落在最小组号（存量数据全为 1，行为与旧版一致）
    const groupNos = [...new Set(list.map((o) => Number(o.groupNo ?? 1)).filter((n) => n > 0))].sort((a, b) => a - b);
    const initialGroup = groupNos[0] || 1;
    setActiveGroupNo(initialGroup);
    const groupRows = list.filter((o) => Number(o.groupNo ?? 1) === initialGroup);
    // 会签属性/批次：从活动组行还原（E9 实测：创建节点表格保留这两列且可能有值，仅添加区无控件）
    const anySign = groupRows.find((o) => o.signOrder != null);
    setSignOrder(anySign?.signOrder ?? 0);
    const anyBatch = groupRows.find((o) => o.batchNo != null);
    setBatchNo(anyBatch?.batchNo ?? 0);
    setSignSortValue(groupRows.map((o) => o.signSortValue).find((v) => v) || undefined);
    // 操作组名称：优先取 group_name 列，回退 condition_json 里存的 name
    const metaName = groupRows.map((o) => o.groupName || parseCondMeta(o.conditionJson).name).find((n) => n);
    setGroupName(metaName || '');
    const anyCanView = groupRows.find((o) => o.canView != null);
    setCanView(anyCanView ? (anyCanView.canView as number) : 1);
    // 条件：取活动组任意一行的 condition_json 还原可视化结构
    const meta = parseCondMeta(groupRows.map((o) => o.conditionJson).find((c) => c));
    setCondLogic(meta.logic === 'OR' ? 'OR' : 'AND');
    setRules(meta.rules || []);
    setLegacyExpr(meta.expr);
    // 协办：取活动组任意一行 isCoadjutant=1 的配置
    const co = groupRows.find((o) => o.isCoadjutant === 1);
    setIsCoadjutant(!!co);
    setCoadjutants(co?.coadjutants || undefined);
    setIsPending(co?.isPending ?? 0);
    setIsModify(co?.isModify ?? 0);
    setSignType(co?.signType);
    setSyncOpen(false);
    setTargetKeys([]);
  }, [open, nodeKey, initialOperators]);

  // 打开时拉取矩阵列表（用于下拉选择与名称反查）
  useEffect(() => {
    if (!open || matrixOptions.length) return;
    (async () => {
      try {
        const r: any = await matrixSvc.list();
        const arr: any[] = Array.isArray(r?.data) ? r.data : [];
        setMatrixOptions(arr.map((m) => ({ value: String(m.id), label: m.matrixName || String(m.id) })));
        setMatrixNameMap(Object.fromEntries(arr.map((m) => [String(m.id), m.matrixName || String(m.id)])));
      } catch {
        /* ignore */
      }
    })();
  }, [open, matrixOptions.length]);

  const matrixFieldLabel = (key: string): string =>
    matrixFields.find((f) => f.fieldKey === key)?.displayName || key;

  // 条件维度是否组织型（部门/分部）——仅这类维度按 bhxj 做范围展开
  const isOrgCond = (key: string): boolean => {
    const bt = matrixFields.find((f) => f.fieldKey === key)?.browserType;
    return bt === 4 || bt === 57 || bt === 164 || bt === 194;
  };

  // 选择矩阵 → 拉字段 → 初始化结果维度与条件映射行
  const onSelectMatrix = async (id: string) => {
    setSelMatrixId(id);
    setValueField(undefined);
    setCondRows([]);
    setMatrixFields([]);
    if (!id) return;
    try {
      const fr: any = await matrixSvc.fields(id);
      const fs: WfMatrixField[] = Array.isArray(fr?.data) ? fr.data : [];
      setMatrixFields(fs);
      setValueField(fs.find((f) => f.fieldType === 1)?.fieldKey);
      setCondRows(fs.filter((f) => f.fieldType === 0).map((f) => ({ condField: f.fieldKey!, source: 'form', bhxj: 0 })));
    } catch {
      /* ignore */
    }
  };

  const addMatrixOperator = () => {
    if (!groupName.trim()) {
      message.warning('请输入操作组名称');
      return;
    }
    if (!selMatrixId) {
      message.warning('请选择矩阵');
      return;
    }
    if (!valueField) {
      message.warning('请选择结果维度');
      return;
    }
    for (const r of condRows) {
      if (r.source === 'form' && !(r.formField || '').trim()) {
        message.warning(`条件「${matrixFieldLabel(r.condField)}」请填写表单字段名`);
        return;
      }
      if ((r.source === 'fixedDept' || r.source === 'fixedBranch') && !r.fixedId) {
        message.warning(`条件「${matrixFieldLabel(r.condField)}」请选择固定的部门/分部`);
        return;
      }
    }
    const cfg: MatrixCfgJson = { matrixId: selMatrixId, valueField, conditions: condRows.map(condRowToCond) };
    const row: WfNodeOperator = {
      groupNo: activeGroupNo,
      opType: 99,
      objId: selMatrixId,
      matrixJson: JSON.stringify(cfg),
      levelMin,
      levelMax,
      signOrder,
      batchNo,
      signSortValue,
      groupName: groupName.trim(),
      canView,
      conditionJson: buildCondJson({ name: groupName.trim(), logic: condLogic, rules, expr: legacyExpr }),
      isCoadjutant: isCoadjutant ? 1 : 0,
      coadjutants: isCoadjutant ? coadjutants || '' : undefined,
      isPending: isCoadjutant ? isPending : 0,
      isModify: isCoadjutant ? isModify : 0,
      signType: isCoadjutant ? signType : undefined,
    };
    setOps((prev) => [...prev, row]);
    message.success('已添加矩阵操作者');
  };

  // 打开时加载部门/角色/岗位字典（数量小，一次性）；人员改为**按需精确查**
  useEffect(() => {
    if (!open || dictLoaded) return;
    setDictLoaded(true);
    (async () => {
      const data = await loadPersonOrgData();
      setDeptMap(Object.fromEntries(data.depts.map((i) => [i.id, i.name])));
      setRoleMap(Object.fromEntries(data.roles.map((i) => [i.id, i.name])));
      setPostMap(Object.fromEntries(data.posts.map((i) => [i.id, i.name])));
    })();
  }, [open, dictLoaded]);

  // 人员：渲染时未命中即补查（/user/detail + 模块级缓存），不再全量拉取
  useEffect(() => {
    if (!open || missedUserIds.current.size === 0) return;
    const ids = Array.from(missedUserIds.current);
    fetchUserNames(ids)
      .then((items) => {
        setUserMap((m) => {
          const next = { ...m };
          items.forEach((i) => {
            next[i.id] = i.name;
          });
          return next;
        });
        ids.forEach((id) => missedUserIds.current.delete(id));
      })
      .catch(() => {});
  });

  const scopeTag = (b?: number) => (b === 1 ? '（含下级）' : b === 2 ? '（含上级）' : b === 3 ? '（逐级向上）' : '（本部）');

  /** 单值解析：按类型从字典取显示名（人员未命中时登记到 missedUserIds，下一轮 effect 补查） */
  const resolveOne = (opType: number | undefined, id: string): string => {
    switch (opType) {
      case 3: {
        const hit = userMap[id];
        if (hit) return hit;
        if (id && id !== '0') missedUserIds.current.add(id);
        return id;
      }
      case 1:
        return deptMap[id] || id;
      case 2:
        return roleMap[id] || id;
      case 58:
        return postMap[id] || id;
      default:
        return id;
    }
  };

  /** 名称：objId 可能是逗号分隔的多个 id（多选），逐个解析后拼接 */
  const nameOf = (r: WfNodeOperator): string => {
    const raw = (r.objId || '').trim();
    if (r.opType === 99) {
      const cfg = parseMatrixCfg(r.matrixJson);
      const mName = matrixNameMap[raw] || raw || '未选择矩阵';
      if (!cfg) return mName;
      const conds = (cfg.conditions || []).map((c) => `${matrixFieldLabel(c.condField)}=${wfFieldLabel(c.wfField)}`).join(' 且 ');
      return `${mName}（取：${matrixFieldLabel(cfg.valueField)}）${conds ? `｜${conds}` : ''}`;
    }
    if (!raw) return '';
    if ([5, 6, 42, 43].includes(r.opType ?? -1)) return `字段：${raw}`;
    const names = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((id) => resolveOne(r.opType, id))
      .join('、');
    return r.opType === 1 ? `${names}${scopeTag(r.bhxj)}` : names;
  };

  const typeOf = (r: WfNodeOperator) =>
    r.opType === 1 ? '指定部门（属于）' : TYPE_LABELS[r.opType ?? -1] ?? `类型${r.opType}`;

  const condMetaOf = (r: WfNodeOperator) => parseCondMeta(r.conditionJson);

  /** 当前编辑态（组名/可见性/条件/协办）→ 行的组级属性补丁。
   * 存量数据 group_name/condition_json 可能都为空；保存时补默认组名，避免“删除组后保存被名称校验卡住”。 */
  const effectiveGroupName = () => groupName.trim() || `操作组 ${activeGroupNo}`;
  const groupPatch = () => ({
    groupName: effectiveGroupName(),
    canView,
    conditionJson: buildCondJson({ name: effectiveGroupName(), logic: condLogic, rules, expr: legacyExpr }),
    isCoadjutant: isCoadjutant ? 1 : 0,
    coadjutants: isCoadjutant ? coadjutants || '' : undefined,
    isPending: isCoadjutant ? isPending : 0,
    isModify: isCoadjutant ? isModify : 0,
    signType: isCoadjutant ? signType : undefined,
  });

  /**
   * 保存前回写：仅把当前编辑态覆盖到 activeGroupNo 的行；其它组保留各自原值（E9 多组语义）。
   * E9 实测校正：创建节点表格保留会签属性/条件/批次列（只是添加区无控件），不强制清空旧值。
   */
  const buildFinalOps = (source: WfNodeOperator[] = ops): WfNodeOperator[] => {
    const patch = groupPatch();
    return source.map((o) =>
      Number(o.groupNo ?? 1) === activeGroupNo ? { ...o, ...patch } : o);
  };

  /** 组列表（去重、按编号排序）。
   * 新增的空操作组还没有 ops 行，也必须出现在下拉里，否则用户无法删除刚新增的组。 */
  const groupNos = useMemo(
    () => [...new Set([
      ...ops.map((o) => Number(o.groupNo ?? 1)).filter((n) => n > 0),
      activeGroupNo,
    ].filter((n) => n > 0))].sort((a, b) => a - b),
    [ops, activeGroupNo],
  );

  /** 切换活动组：先把当前编辑态写回旧组，再从目标组还原 state */
  const switchGroup = (targetNo: number) => {
    if (targetNo === activeGroupNo) return;
    const patch = groupPatch();
    const nextOps = ops.map((o) =>
      Number(o.groupNo ?? 1) === activeGroupNo ? { ...o, ...patch } : o);
    setOps(nextOps);
    const rows = nextOps.filter((o) => Number(o.groupNo ?? 1) === targetNo);
    const metaName = rows.map((o) => o.groupName || parseCondMeta(o.conditionJson).name).find((n) => n);
    setGroupName(metaName || '');
    const anyCanView = rows.find((o) => o.canView != null);
    setCanView(anyCanView ? (anyCanView.canView as number) : 1);
    const meta = parseCondMeta(rows.map((o) => o.conditionJson).find((c) => c));
    setCondLogic(meta.logic === 'OR' ? 'OR' : 'AND');
    setRules(meta.rules || []);
    setLegacyExpr(meta.expr);
    const co = rows.find((o) => o.isCoadjutant === 1);
    setIsCoadjutant(!!co);
    setCoadjutants(co?.coadjutants || undefined);
    setIsPending(co?.isPending ?? 0);
    setIsModify(co?.isModify ?? 0);
    setSignType(co?.signType);
    const anySign = rows.find((o) => o.signOrder != null);
    setSignOrder(anySign?.signOrder ?? 0);
    const anyBatch = rows.find((o) => o.batchNo != null);
    setBatchNo(anyBatch?.batchNo ?? 0);
    setSignSortValue(rows.map((o) => o.signSortValue).find((v) => v) || undefined);
    setActiveGroupNo(targetNo);
    setSelectedKeys([]);
  };

  /** 新增操作组：当前组状态写回 → 切到新组号 → 清空表单态等待录入 */
  const addGroup = () => {
    const patch = groupPatch();
    const nextOps = ops.map((o) =>
      Number(o.groupNo ?? 1) === activeGroupNo ? { ...o, ...patch } : o);
    const maxNo = Math.max(0, ...nextOps.map((o) => Number(o.groupNo ?? 1)), activeGroupNo);
    const newNo = maxNo + 1;
    setOps(nextOps);
    setActiveGroupNo(newNo);
    // 默认组名：空组可以删除，也可以直接添加操作者后保存，不需要先手填名称
    setGroupName(`操作组 ${newNo}`);
    setCanView(1);
    setCondLogic('AND');
    setRules([]);
    setLegacyExpr(undefined);
    setIsCoadjutant(false);
    setCoadjutants(undefined);
    setIsPending(0);
    setIsModify(0);
    setSignType(undefined);
    setSignSortValue(undefined);
    setSelectedKeys([]);
  };

  /** 删除当前操作组（含其下所有操作者行） */
  const removeGroup = () => {
    // 创建节点仍需至少一组可发起人员；其它节点允许删除到 0 组（点击保存后清空）。
    if (isCreateNode && groupNos.length <= 1) {
      message.warning('创建节点至少要保留一个操作组');
      return;
    }
    const nextOps = ops.filter((o) => Number(o.groupNo ?? 1) !== activeGroupNo);
    setOps(nextOps);
    const remaining = [...new Set(nextOps.map((o) => Number(o.groupNo ?? 1)))].sort((a, b) => a - b);
    const target = remaining[0] ?? 1;
    const rows = nextOps.filter((o) => Number(o.groupNo ?? 1) === target);
    const metaName = rows.map((o) => o.groupName || parseCondMeta(o.conditionJson).name).find((n) => n);
    setGroupName(metaName || (remaining.length ? `操作组 ${target}` : ''));
    setActiveGroupNo(target);
    setSelectedKeys([]);
    message.success(remaining.length ? '操作组已删除，请点保存生效' : '已删除全部操作组，请点保存清空');
  };

  /** 存为本地模板（当前组的行配置） */
  const saveGroupTemplate = () => {
    if (!groupName.trim()) {
      message.warning('请先填写操作组名称');
      return;
    }
    try {
      const all = JSON.parse(localStorage.getItem('wf_operator_group_templates') || '{}');
      const rows = ops.filter((o) => Number(o.groupNo ?? 1) === activeGroupNo);
      all[groupName.trim()] = rows.map((o) => {
        const { id, nodeId, ...rest } = o as any;
        return rest;
      });
      localStorage.setItem('wf_operator_group_templates', JSON.stringify(all));
      setTemplateNames(Object.keys(all));
      message.success('操作组已存为本地模板（不跨设备）');
    } catch {
      message.error('模板保存失败');
    }
  };

  /** 从本地模板导入为当前组（覆盖当前组的行） */
  const loadGroupTemplate = (name: string) => {
    try {
      const all = JSON.parse(localStorage.getItem('wf_operator_group_templates') || '{}');
      const rows = all[name];
      if (!Array.isArray(rows) || !rows.length) {
        message.warning('模板为空');
        return;
      }
      const imported = rows.map((r: any) => ({ ...r, groupNo: activeGroupNo }));
      const nextOps = ops.filter((o) => Number(o.groupNo ?? 1) !== activeGroupNo).concat(imported);
      setOps(nextOps);
      setGroupName(name);
      const first = imported[0];
      setCanView((first?.canView as number) ?? 1);
      const m = parseCondMeta(first?.conditionJson);
      setCondLogic(m.logic === 'OR' ? 'OR' : 'AND');
      setRules(m.rules || []);
      setLegacyExpr(m.expr);
      setIsCoadjutant(first?.isCoadjutant === 1);
      setCoadjutants(first?.coadjutants || undefined);
      setIsPending(first?.isPending ?? 0);
      setIsModify(first?.isModify ?? 0);
      setSignType(first?.signType);
      message.success(`已导入模板「${name}」`);
    } catch {
      message.error('模板导入失败');
    }
  };

  /** 添加操作者设置：校验 → 追加一行 */
  const addOperator = () => {
    if (!groupName.trim()) {
      message.warning('请输入操作组名称');
      return;
    }
    // 创建节点不允许动态类型（防御：即便界面状态残留也不落库）
    if (isCreateNode && !operatorKinds.some((k) => k.value === kind)) {
      message.warning('创建节点仅支持指定人/部门/分部/角色/岗位/所有人');
      return;
    }
    const type = KIND_OP[kind];
    const needObj = !['all', 'creator', 'creatorLeader', 'selfDept'].includes(kind);
    if (needObj && !objId) {
      message.warning('请选择操作者对象');
      return;
    }
    const row: WfNodeOperator = {
      groupNo: activeGroupNo,
      opType: type,
      objId: needObj ? String(objId) : '',
      bhxj: kind === 'branch' ? 1 : kind === 'dept' || kind === 'selfDept' ? bhxj : undefined,
      levelMin,
      levelMax,
      signOrder,
      batchNo,
      signSortValue,
      groupName: groupName.trim(),
      canView,
      conditionJson: buildCondJson({ name: groupName.trim(), logic: condLogic, rules, expr: legacyExpr }),
      // 协办配置（组级开关，逐行携带）
      isCoadjutant: isCoadjutant ? 1 : 0,
      coadjutants: isCoadjutant ? coadjutants || '' : undefined,
      isPending: isCoadjutant ? isPending : 0,
      isModify: isCoadjutant ? isModify : 0,
      signType: isCoadjutant ? signType : undefined,
    };
    setOps((prev) => [...prev, row]);
    setObjId(undefined);
    message.success('已添加操作者设置');
  };

  const batchRemove = () => {
    if (!selectedKeys.length) return;
    setOps((prev) => prev.filter((_, i) => !selectedKeys.includes(String(i))));
    setSelectedKeys([]);
  };

  const handleSave = async () => {
    if (!nodeKey) return;
    // E9：创建节点只保留 6 类静态操作者（导入的旧配置中 17/18/19 等动态类型在此剔除）
    const allowedCreateOps = [3, 1, 30, 2, 58, 4];
    const sourceOps = isCreateNode
      ? ops.filter((o) => allowedCreateOps.includes(Number(o.opType)))
      : ops;
    if (isCreateNode && sourceOps.length === 0) {
      message.warning('创建节点必须配置至少一组可发起人员（指定人/部门/分部/角色/岗位/所有人）');
      return;
    }
    // 普通节点允许清空操作者；空组无行时无需组名，有行时 groupPatch 会补默认组名。
    const finalOps = buildFinalOps(sourceOps);
    if (draftMode) {
      onSaved?.(nodeKey, finalOps);
      onClose();
      return;
    }
    const modeler = getActiveModeler();
    const element = modeler?.get('elementRegistry')?.get(nodeKey);
    if (!element) {
      message.error('画布未就绪，无法保存');
      return;
    }
    setSaving(true);
    try {
      const ext = getWfNodeExt(element) || {};
      setWfNodeExt(modeler, element, { ...ext, operator: finalOps.map(toExt) });
      onSaved?.(nodeKey, finalOps);
      message.success('操作者已保存（已写入 BPMN 扩展）');
      onClose();
    } catch (e: any) {
      message.error(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const openSync = () => {
    setSyncOpen(true);
    const modeler = getActiveModeler();
    const reg: any = modeler?.get('elementRegistry');
    const nodes: any[] = reg ? reg.filter((el: any) => el.type === 'bpmn:UserTask') : [];
    setNodeOptions(
      nodes
        .filter((n) => n.id !== nodeKey)
        .map((n) => ({ value: n.id, label: (n.businessObject?.name as string) || n.id })),
    );
  };

  const handleSync = async () => {
    if (!nodeKey) return;
    if (!targetKeys.length) {
      message.warning('请选择要同步的目标节点');
      return;
    }
    const finalOps = buildFinalOps();
    const modeler = getActiveModeler();
    const reg: any = modeler?.get('elementRegistry');
    if (!reg) {
      message.error('画布未就绪，无法同步');
      return;
    }
    setSyncing(true);
    try {
      for (const tk of targetKeys) {
        const el = reg.get(tk);
        if (el) {
          const ext = getWfNodeExt(el) || {};
          setWfNodeExt(modeler, el, { ...ext, operator: finalOps.map(toExt) });
        }
      }
      message.success('已同步到所选节点（BPMN 扩展）');
      setSyncOpen(false);
    } catch (e: any) {
      message.error(e?.message || '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  /** 按类型渲染对象选择器（统一走人员与组织选择弹窗） */
  const renderPicker = () => {
    switch (kind) {
      case 'user':
        return (
          <PersonOrgField browserType={1} value={objId} onChange={(v) => setObjId(v || undefined)} placeholder="选择人员" />
        );
      case 'dept':
        return (
          <Space size={8}>
            <Select style={{ width: 110 }} value={bhxj} options={BHXJ} onChange={setBhxj} />
            <PersonOrgField browserType={2} value={objId} onChange={(v) => setObjId(v || undefined)} placeholder="选择部门" />
          </Space>
        );
      case 'branch':
        return (
          <Space size={8}>
            <Select style={{ width: 110 }} value={bhxj} options={BHXJ} onChange={setBhxj} />
            <PersonOrgField browserType={18} value={objId} onChange={(v) => setObjId(v || undefined)} placeholder="选择分部" />
          </Space>
        );
      case 'role':
        return (
          <PersonOrgField browserType={3} value={objId} onChange={(v) => setObjId(v || undefined)} placeholder="选择角色" />
        );
      case 'post':
        return (
          <PersonOrgField browserType={4} value={objId} onChange={(v) => setObjId(v || undefined)} placeholder="选择岗位" />
        );
      case 'selfDept':
        return (
          <Space size={8}>
            <Select style={{ width: 110 }} value={bhxj} options={BHXJ} onChange={setBhxj} />
            <span style={{ color: 'var(--th-text-tertiary, #999)' }}>办理人所在部门成员</span>
          </Space>
        );
      default:
        return <span style={{ color: 'var(--th-text-tertiary, #999)' }}>无需选择对象</span>;
    }
  };

  const generalTab = (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12 }}>
        <Radio.Group
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setObjId(undefined);
          }}
          options={operatorKinds}
        />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
        {renderPicker()}
        <Space size={4}>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>安全级别：</span>
          <InputNumber style={{ width: 64 }} min={0} max={100} value={levelMin} onChange={(v) => setLevelMin(v ?? undefined)} />
          <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>-</span>
          <InputNumber style={{ width: 64 }} min={0} max={100} value={levelMax} onChange={(v) => setLevelMax(v ?? undefined)} />
        </Space>
      </div>
      {/* E9：创建节点不配会签/批次/条件/协办 —— 这些是审批节点的流转控制 */}
      {!isCreateNode && (
      <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, marginTop: 12 }}>
        <Space size={4}>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>会签属性：</span>
          <Select style={{ width: 120 }} value={signOrder} options={SIGN_ORDERS} onChange={setSignOrder} />
        </Space>
        <Space size={4}>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>批次：</span>
          <InputNumber style={{ width: 80 }} min={0} value={batchNo} onChange={(v) => setBatchNo(v ?? 0)} />
        </Space>
        <Space size={4}>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>签字顺序：</span>
          <InputNumber
            style={{ width: 100 }}
            min={0} max={999.99} step={0.01} precision={2}
            placeholder="留空不排序"
            value={signSortValue == null ? null : Number(signSortValue)}
            onChange={(v) => setSignSortValue(v == null ? undefined : String(v))}
          />
          <span style={{ color: 'var(--th-text-quaternary, #bbb)', fontSize: 12 }}>依次审批时按此值升序派单</span>
        </Space>
      </div>

      {/* 生效条件（AND/OR + 可视化规则） */}
      <Divider titlePlacement="left" style={{ margin: '16px 0 8px' }}>生效条件</Divider>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
        <Space size={4}>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>逻辑关系：</span>
          <Radio.Group
            value={condLogic}
            onChange={(e) => setCondLogic(e.target.value)}
            optionType="button"
            options={[
              { value: 'AND', label: '满足全部(且)' },
              { value: 'OR', label: '满足任一(或)' },
            ]}
          />
        </Space>
      </div>
      <div style={{ marginTop: 8 }}>
        {rules.map((r, idx) => (
          <Space key={idx} size={6} style={{ marginBottom: 6 }}>
            <Input
              style={{ width: 160 }}
              placeholder="字段名"
              value={r.field}
              onChange={(e) => {
                const next = [...rules];
                next[idx] = { ...r, field: e.target.value };
                setRules(next);
              }}
            />
            <Select
              style={{ width: 90 }}
              value={r.op}
              options={COND_OP_OPTIONS}
              onChange={(v) => {
                const next = [...rules];
                next[idx] = { ...r, op: v };
                setRules(next);
              }}
            />
            <Input
              style={{ width: 160 }}
              placeholder="值"
              value={r.value}
              onChange={(e) => {
                const next = [...rules];
                next[idx] = { ...r, value: e.target.value };
                setRules(next);
              }}
            />
            <Button
              size="small"
              icon={<DeleteOutlined />}
              onClick={() => setRules(rules.filter((_, i) => i !== idx))}
            />
          </Space>
        ))}
        <div>
          <Button
            size="small"
            type="dashed"
            onClick={() => setRules([...rules, { field: '', op: 'eq', value: '' }])}
          >
            添加条件
          </Button>
        </div>
        <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12, marginTop: 6 }}>
          {condDesc(condLogic, rules, legacyExpr)}
        </div>
      </div>

      {/* 协办 / 征询意见人 */}
      <Divider titlePlacement="left" style={{ margin: '16px 0 8px' }}>协办 / 征询意见人</Divider>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Space size={8}>
          <Switch checked={isCoadjutant} onChange={setIsCoadjutant} />
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>启用协办/征询（非阻塞知会，生成协办待办，不门禁流转）</span>
        </Space>
        {isCoadjutant && (
          <>
            <PersonOrgField
              browserType={1}
              value={coadjutants}
              onChange={(v) => setCoadjutants(v || undefined)}
              placeholder="选择协办/征询意见人（人员）"
            />
            <Space size={16}>
              <Space size={4}>
                <span style={{ color: 'var(--th-text-secondary, #666)' }}>生成待办：</span>
                <Switch checked={isPending === 1} onChange={(v) => setIsPending(v ? 1 : 0)} />
              </Space>
              <Space size={4}>
                <span style={{ color: 'var(--th-text-secondary, #666)' }}>可改表单：</span>
                <Switch checked={isModify === 1} onChange={(v) => setIsModify(v ? 1 : 0)} />
              </Space>
            </Space>
          </>
        )}
      </Space>
      </>
      )}

      <div style={{ textAlign: 'right', marginTop: 12 }}>
        <Button type="primary" onClick={addOperator}>
          添加操作者设置
        </Button>
      </div>
    </>
  );

  return (
    <Modal
      title={`添加操作组${nodeName ? `（${nodeName}）` : ''}`}
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      confirmLoading={saving}
      width={1080}
      destroyOnHidden
      okText="保 存"
      cancelText="取消"
    >
      {/* 多组管理（E9 对齐，A 档：配置多组、运行期拍平） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--th-text-secondary, #666)' }}>当前操作组：</span>
        <Select
          style={{ width: 200 }}
          value={activeGroupNo}
          onChange={switchGroup}
          options={groupNos.map((n) => {
            const row = ops.find((o) => Number(o.groupNo ?? 1) === n);
            const nm = row?.groupName || parseCondMeta(row?.conditionJson).name;
            return { value: n, label: nm ? `${nm}（组${n}）` : `操作组 ${n}` };
          })}
        />
        <Button size="small" icon={<PlusOutlined />} onClick={addGroup}>新增组</Button>
        <Button size="small" danger icon={<DeleteOutlined />} onClick={removeGroup}>删除组</Button>
        <Divider type="vertical" />
        <Button size="small" icon={<SaveOutlined />} onClick={saveGroupTemplate}>存为模板</Button>
        <Select
          style={{ width: 160 }}
          placeholder="导入模板"
          value={undefined}
          options={templateNames.map((n) => ({ value: n, label: n }))}
          onChange={(v) => { loadGroupTemplate(v); }}
        />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <span>操作组名称：</span>
        <Input
          style={{ width: 320 }}
          value={groupName}
          maxLength={100}
          placeholder="请输入操作组名称"
          onChange={(e) => setGroupName(e.target.value)}
        />
        <span style={{ color: 'var(--th-error, #ff4d4f)' }}>*</span>
        <Space size={6} style={{ marginLeft: 16 }}>
          <span style={{ color: 'var(--th-text-secondary, #666)' }}>可见性：</span>
          <Select
            style={{ width: 120 }}
            value={canView}
            onChange={setCanView}
            options={[
              { value: 1, label: '表单可见' },
              { value: 0, label: '表单不可见' },
            ]}
          />
        </Space>
        <Button icon={<LinkOutlined />} onClick={openSync}>
          同步到其它节点
        </Button>
      </div>
      <Tabs
        items={[
          { key: 'general', label: '通用', children: generalTab },
          {
            key: 'matrix',
            label: '矩阵对应',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size="middle">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
                  <Space size={4}>
                    <span style={{ color: 'var(--th-text-secondary, #666)' }}>选择矩阵：</span>
                    <Select
                      style={{ width: 260 }}
                      showSearch
                      value={selMatrixId}
                      placeholder="选择组织矩阵"
                      options={matrixOptions}
                      optionFilterProp="label"
                      onChange={onSelectMatrix}
                    />
                  </Space>
                  <Space size={4}>
                    <span style={{ color: 'var(--th-text-secondary, #666)' }}>操作者（结果维度）：</span>
                    <Select
                      style={{ width: 200 }}
                      value={valueField}
                      placeholder="选择结果维度"
                      options={matrixFields
                        .filter((f) => f.fieldType === 1)
                        .map((f) => ({ value: f.fieldKey, label: f.displayName }))}
                      onChange={setValueField}
                    />
                  </Space>
                </div>

                <div>
                  <div style={{ marginBottom: 6, color: 'var(--th-text-secondary, #666)' }}>
                    条件（多条件为「并且」关系，流程到该节点时按这些条件取值，到矩阵里匹配数据行）：
                  </div>
                  {condRows.length === 0 && <Empty description="该矩阵暂无条件维度" />}
                  {condRows.map((row, idx) => (
                    <Space
                      key={row.condField}
                      size={6}
                      style={{ marginBottom: 6, display: 'flex', alignItems: 'center' }}
                    >
                      <span style={{ width: 110 }}>{matrixFieldLabel(row.condField)}</span>
                      <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>属于</span>
                      <Select
                        style={{ width: 120 }}
                        value={row.source}
                        options={COND_SOURCE_OPTIONS}
                        onChange={(v) => {
                          const next = [...condRows];
                          next[idx] = {
                            ...row,
                            source: v as CondSource,
                            formField: v === 'form' ? row.formField : undefined,
                            fixedId: v === 'fixedDept' || v === 'fixedBranch' ? row.fixedId : undefined,
                          };
                          setCondRows(next);
                        }}
                      />
                      {row.source === 'form' && (
                        <Input
                          style={{ width: 160 }}
                          placeholder="表单字段名"
                          value={row.formField || ''}
                          onChange={(e) => {
                            const next = [...condRows];
                            next[idx] = { ...row, formField: e.target.value };
                            setCondRows(next);
                          }}
                        />
                      )}
                      {row.source === 'fixedDept' && (
                        <PersonOrgField
                          browserType={2}
                          value={row.fixedId}
                          onChange={(v) => {
                            const next = [...condRows];
                            next[idx] = { ...row, fixedId: v || '' };
                            setCondRows(next);
                          }}
                          placeholder="选择部门"
                        />
                      )}
                      {row.source === 'fixedBranch' && (
                        <PersonOrgField
                          browserType={18}
                          value={row.fixedId}
                          onChange={(v) => {
                            const next = [...condRows];
                            next[idx] = { ...row, fixedId: v || '' };
                            setCondRows(next);
                          }}
                          placeholder="选择分部"
                        />
                      )}
                      {isOrgCond(row.condField) && (
                        <Select
                          style={{ width: 104 }}
                          value={row.bhxj ?? 0}
                          options={MATRIX_SCOPE_OPTIONS}
                          title="范围"
                          onChange={(v) => {
                            const next = [...condRows];
                            next[idx] = { ...row, bhxj: v };
                            setCondRows(next);
                          }}
                        />
                      )}
                    </Space>
                  ))}
                </div>

                <Alert
                  type="info"
                  showIcon
                  message="流程到该节点时，按上方条件取到值，到「组织矩阵」匹配数据行，取结果维度的人作为办理人；命中多人则生成多个待办。"
                />

                <div style={{ textAlign: 'right' }}>
                  <Button type="primary" onClick={addMatrixOperator}>
                    添加操作者设置
                  </Button>
                </div>
              </Space>
            ),
          },
        ]}
      />
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          margin: '8px 0',
        }}
      >
        <span>已设操作者</span>
        <Button size="small" icon={<DeleteOutlined />} disabled={!selectedKeys.length} onClick={batchRemove}>
          批量删除
        </Button>
      </div>
      <Table
        rowKey={(_r, i) => String(i)}
        size="small"
        dataSource={ops}
        pagination={false}
        locale={{ emptyText: '暂无操作者，请选择类型后点「添加操作者设置」' }}
        rowSelection={{
          selectedRowKeys: selectedKeys,
          onChange: (keys) => setSelectedKeys(keys),
          columnWidth: 36,
        }}
        columns={[
          {
            title: '操作组', width: 120, dataIndex: 'groupName',
            render: (_: any, r: WfNodeOperator) => {
              const nm = r.groupName || parseCondMeta(r.conditionJson).name;
              return <span>{nm || '操作组'} <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>#{r.groupNo ?? 1}</span></span>;
            },
          },
          { title: '类型', width: 150, dataIndex: 'opType', render: (_: any, r: WfNodeOperator) => typeOf(r) },
          {
            title: '名称',
            dataIndex: 'objId',
            render: (_: any, r: WfNodeOperator) => {
              const name = nameOf(r);
              return name ? <span style={{ color: 'var(--th-primary, #1890ff)' }}>{name}</span> : <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>—</span>;
            },
          },
          {
            title: '级别',
            width: 90,
            render: (_: any, r: WfNodeOperator) =>
              r.levelMin != null && r.levelMax != null ? `${r.levelMin}-${r.levelMax}` : <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>—</span>,
          },
          { title: '会签属性', width: 100, render: (_: any, r: WfNodeOperator) => (r.signOrder ? SIGN_ORDERS.find((s) => s.value === r.signOrder)?.label ?? r.signOrder : '') },
          {
            title: '签字顺序', width: 100,
            render: (_: any, r: WfNodeOperator) => (
              <InputNumber
                size="small" style={{ width: 84 }}
                min={0} max={999.99} step={0.01} precision={2}
                placeholder="—"
                value={r.signSortValue == null ? null : Number(r.signSortValue)}
                onClick={(e) => e.stopPropagation()}
                onChange={(v) => setOps((prev) => prev.map((o) =>
                  o === r ? { ...o, signSortValue: v == null ? undefined : String(v) } : o))}
              />
            ),
          },
          {
            title: '条件',
            width: 220,
            ellipsis: true,
            render: (_: any, r: WfNodeOperator) => {
              const m = condMetaOf(r);
              return <span style={{ color: 'var(--th-text-secondary, #666)' }}>{condDesc(m.logic, m.rules, m.expr)}</span>;
            },
          },
          { title: '批次', width: 70, render: (_: any, r: WfNodeOperator) => r.batchNo ?? 0 },
          {
            title: '协办',
            width: 70,
            render: (_: any, r: WfNodeOperator) =>
              r.isCoadjutant === 1 ? <span style={{ color: 'var(--th-warning, #fa8c16)' }}>是</span> : '',
          },
        ]}
      />
      <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12, marginTop: 8 }}>
        保存为整体覆盖：保存后该节点的操作者以本列表为准（写入 BPMN wf: 扩展，画布自动保存时随流程定义落库）。
      </div>

      {/* 同步到其它节点 */}
      <Modal
        title="同步操作者到其它节点"
        open={syncOpen}
        onCancel={() => setSyncOpen(false)}
        onOk={handleSync}
        confirmLoading={syncing}
        width={520}
        destroyOnHidden
        okText="同 步"
        cancelText="取消"
      >
        <div style={{ marginBottom: 8, color: 'var(--th-text-secondary, #666)' }}>选择目标节点（整体覆盖写入 BPMN 扩展）：</div>
        <Select
          mode="multiple"
          style={{ width: '100%' }}
          value={targetKeys}
          onChange={setTargetKeys}
          options={nodeOptions}
          placeholder="请选择目标节点"
          showSearch
          optionFilterProp="label"
        />
      </Modal>
    </Modal>
  );
};

export default NodeOperatorModal;
