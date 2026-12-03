import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { PersonOrgField } from '@/components/FormMode/PersonOrgPicker';
import { superviseApi } from '@/services/workflow';
import * as matrixSvc from '@/pages/System/Matrix/service';
import { BHXJ } from '../wfDict';

/**
 * 流程「督办设置」结构化编辑器（对应 E9 路径设置 → 高级设置 → 督办设置）。
 *
 * <p>E9 的督办设置不是自由文本，而是一组「添加督办者设置」行：
 * 每行 = 类型 + 对象 + 安全级别 + 生效条件 (+ 允许强制收回)。
 * 运行期每推进一步就按这些行重算一遍督办人（E9: {@code SuperviseManagerBiz#setSupervise}），
 * 写入运行表后由督办中心自动列出 —— <b>无需人工填写实例</b>。</p>
 *
 * <p>类型下拉按 E9 分三组：<b>通用 / 表单字段 / 矩阵对应</b>；
 * 语义与本项目「节点操作者设置」同源（同一套 {@code opType}），
 * 因此后端可直接复用 {@code WfOperatorResolver} 解析督办人，无需第二套解析逻辑。</p>
 */

/**
 * 督办者类型分组（与 E9 OperatorItemType 的三大组对应）。
 * 通用组：与节点操作者同源；表单字段组：objId 存表单字段名；矩阵对应组：objId 存 matrixId。
 */
type SupKind =
  | 'user'
  | 'dept'
  | 'branch'
  | 'role'
  | 'post'
  | 'all'
  | 'creator'
  | 'creatorLeader'
  | 'selfDept'
  | 'fieldUser'
  | 'fieldUserLeader'
  | 'fieldDept'
  | 'fieldRole'
  | 'matrix';

interface KindOption {
  value: SupKind;
  label: string;
}

/** 通用组（E9：指定人/指定部门/指定分部/指定角色/指定岗位/所有人/流程创建人 + 本项目扩展） */
const GENERAL_OPTIONS: KindOption[] = [
  { value: 'user', label: '指定人' },
  { value: 'dept', label: '指定部门' },
  { value: 'branch', label: '指定分部' },
  { value: 'role', label: '指定角色' },
  { value: 'post', label: '指定岗位' },
  { value: 'all', label: '所有人' },
  { value: 'creator', label: '流程创建人' },
  { value: 'creatorLeader', label: '创建人上级' },
  { value: 'selfDept', label: '本部门' },
];

/** 表单字段组（E9：人力资源/部门/角色/岗位…，本项目以「表单字段名」为取值来源） */
const FIELD_OPTIONS: KindOption[] = [
  { value: 'fieldUser', label: '字段-人员' },
  { value: 'fieldUserLeader', label: '字段-人员上级' },
  { value: 'fieldDept', label: '字段-部门' },
  { value: 'fieldRole', label: '字段-角色' },
];

/** 矩阵对应组（类型固定为「组织矩阵」，对象由矩阵选择器指定） */
const MATRIX_OPTIONS: KindOption[] = [{ value: 'matrix', label: '组织矩阵' }];

/** 类型 → opType（与后端 WfOperatorResolver 对齐） */
const KIND_OP: Record<SupKind, number> = {
  user: 3,
  dept: 1,
  branch: 1,
  role: 2,
  post: 58,
  all: 4,
  creator: 17,
  creatorLeader: 18,
  selfDept: 19,
  fieldUser: 5,
  fieldUserLeader: 6,
  fieldDept: 42,
  fieldRole: 43,
  matrix: 99,
};

/** opType → 类型（回显用；分支/部门同 opType，靠对象区分） */
const OP_KIND: Record<number, SupKind> = {
  3: 'user',
  1: 'dept',
  2: 'role',
  58: 'post',
  4: 'all',
  17: 'creator',
  18: 'creatorLeader',
  19: 'selfDept',
  5: 'fieldUser',
  6: 'fieldUserLeader',
  42: 'fieldDept',
  43: 'fieldRole',
  99: 'matrix',
};

/** 类型中文名（回显；与后端 OP_TYPE_NAMES 一致） */
const KIND_LABEL: Record<SupKind, string> = {
  user: '指定人',
  dept: '指定部门',
  branch: '指定分部',
  role: '指定角色',
  post: '指定岗位',
  all: '所有人',
  creator: '流程创建人',
  creatorLeader: '创建人上级',
  selfDept: '本部门',
  fieldUser: '字段-人员',
  fieldUserLeader: '字段-人员上级',
  fieldDept: '字段-部门',
  fieldRole: '字段-角色',
  matrix: '组织矩阵',
};

/** 无需选择对象的类型 */
const NO_OBJ_KINDS: SupKind[] = ['all', 'creator', 'creatorLeader', 'selfDept'];

/** 字段类类型（objId 存表单字段名） */
const FIELD_KINDS: SupKind[] = ['fieldUser', 'fieldUserLeader', 'fieldDept', 'fieldRole'];

/** 条件运算符 */
const COND_OP_OPTIONS = [
  { value: 'eq', label: '等于' },
  { value: 'ne', label: '不等于' },
  { value: 'gt', label: '大于' },
  { value: 'lt', label: '小于' },
  { value: 'contains', label: '包含' },
];

const OP_CN: Record<string, string> = {
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  lt: '小于',
  contains: '包含',
};

/** 单条条件规则 */
interface SupRule {
  /** 前端内部稳定标识 */
  rowKey: string;
  field: string;
  op: string;
  value: string;
}

/** 一行督办者设置（前端编辑模型） */
interface SupRow {
  /** 前端内部稳定标识（用于 React key 与行定位） */
  rowKey: string;
  id?: any;
  opType: number;
  objId?: string;
  objName?: string;
  bhxj: number;
  levelMin?: number;
  levelMax?: number;
  conditionJson?: string;
  matrixJson?: string;
  isForceRecall: number;
  enabled: number;
  remark?: string;
}

/** 矩阵条件来源（与节点操作者设置同构） */
type CondSource = 'form' | 'creatorDept' | 'creatorDivision' | 'fixedDept' | 'fixedBranch';

const COND_SOURCE_OPTIONS: { value: CondSource; label: string }[] = [
  { value: 'form', label: '表单字段' },
  { value: 'creatorDept', label: '创建人部门' },
  { value: 'creatorDivision', label: '创建人分部' },
  { value: 'fixedDept', label: '指定部门' },
  { value: 'fixedBranch', label: '指定分部' },
];

interface MatrixCondRow {
  condField: string;
  source: CondSource;
  formField?: string;
  fixedId?: string;
  bhxj?: number;
}

/** 落库的矩阵配置结构（与后端 WfOperatorResolver.MatrixCfg 对齐） */
interface MatrixCfgJson {
  matrixId: string;
  valueField: string;
  conditions: { condField: string; wfField: string; objId?: string; bhxj?: number }[];
}

/** 解析 condition_json：{name, logic, rules} */
const parseCondMeta = (
  cj?: string | null,
): { logic?: 'AND' | 'OR'; rules?: SupRule[] } => {
  if (!cj) return {};
  try {
    const o = JSON.parse(cj);
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      const rules: SupRule[] = Array.isArray(o.rules)
        ? (o.rules as any[]).map((r: any, i: number) => ({
            rowKey: `parsed_${i}`,
            field: r?.field ?? '',
            op: r?.op ?? 'eq',
            value: r?.value ?? '',
          }))
        : undefined;
      return {
        logic: o.logic === 'OR' ? 'OR' : 'AND',
        rules,
      };
    }
  } catch {
    /* 旧数据忽略 */
  }
  return {};
};

const buildCondJson = (logic: 'AND' | 'OR', rules: SupRule[]): string | undefined => {
  const valid = (rules || []).filter((r) => r.field && r.op && r.value !== '');
  if (!valid.length) return undefined;
  // 只落业务字段（rowKey 是前端内部标识，不入库）
  return JSON.stringify({
    logic,
    rules: valid.map((r) => ({ field: r.field, op: r.op, value: r.value })),
  });
};

const condDesc = (logic: 'AND' | 'OR', rules: SupRule[]): string => {
  const valid = (rules || []).filter((r) => r.field && r.op && r.value !== '');
  if (!valid.length) return '无条件（始终生效）';
  const parts = valid.map((r) => `${r.field} ${OP_CN[r.op] || r.op} ${r.value}`);
  return `当 ${parts.join(logic === 'OR' ? ' 或 ' : ' 且 ')}`;
};

/** 矩阵条件行 → 落库结构 */
const condRowToCond = (r: MatrixCondRow): { condField: string; wfField: string; objId?: string; bhxj?: number } => {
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
    if (o && typeof o === 'object' && o.matrixId && o.valueField) {
      return {
        matrixId: String(o.matrixId),
        valueField: String(o.valueField),
        conditions: Array.isArray(o.conditions) ? o.conditions : [],
      };
    }
  } catch {
    /* 忽略 */
  }
  return null;
};

export interface SuperviseSetSettingsProps {
  defId?: string | number;
}

const SuperviseSetSettings: React.FC<SuperviseSetSettingsProps> = ({ defId }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<SupRow[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  /** 正在编辑的行（为空表示新增） */
  const [editingRow, setEditingRow] = useState<SupRow | null>(null);

  // 「添加督办者设置」弹窗状态
  const [typeTab, setTypeTab] = useState<string>('general');
  const [kind, setKind] = useState<SupKind>('user');
  const [objId, setObjId] = useState<string | undefined>();
  const [fieldName, setFieldName] = useState<string>('');
  const [bhxj, setBhxj] = useState<number>(0);
  const [levelMin, setLevelMin] = useState<number | undefined>();
  const [levelMax, setLevelMax] = useState<number | undefined>();
  const [condLogic, setCondLogic] = useState<'AND' | 'OR'>('AND');
  const [rules, setRules] = useState<SupRule[]>([]);
  const [isForceRecall, setIsForceRecall] = useState(false);

  // 矩阵配置
  const [matrixOptions, setMatrixOptions] = useState<{ value: string; label: string }[]>([]);
  const [matrixNameMap, setMatrixNameMap] = useState<Record<string, string>>({});
  const [selMatrixId, setSelMatrixId] = useState<string | undefined>();
  const [matrixFields, setMatrixFields] = useState<matrixSvc.WfMatrixField[]>([]);
  const [valueField, setValueField] = useState<string | undefined>();
  const [condRows, setCondRows] = useState<MatrixCondRow[]>([]);

  const load = useCallback(async () => {
    if (defId == null) {
      setRows([]);
      return;
    }
    setLoading(true);
    try {
      const res: any = await superviseApi.listConfig(defId);
      const list: any[] = Array.isArray(res?.data) ? res.data : [];
      setRows(
        list.map((r, i) => ({
          rowKey: r.id ? `id_${r.id}` : `idx_${i}`,
          id: r.id,
          opType: r.opType,
          objId: r.objId,
          objName: r.objName,
          bhxj: r.bhxj ?? 0,
          levelMin: r.levelMin,
          levelMax: r.levelMax,
          conditionJson: r.conditionJson,
          matrixJson: r.matrixJson,
          isForceRecall: r.isForceRecall ?? 0,
          enabled: r.enabled ?? 1,
          remark: r.remark,
        })),
      );
    } catch (e: any) {
      message.error(e?.msg || e?.message || '加载督办设置失败');
    } finally {
      setLoading(false);
    }
  }, [defId]);

  useEffect(() => {
    load();
  }, [load]);

  // 打开弹窗时拉矩阵列表
  useEffect(() => {
    if (!addOpen || matrixOptions.length) return;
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
  }, [addOpen, matrixOptions.length]);

  const save = async () => {
    if (defId == null) {
      message.error('请先保存流程定义');
      return;
    }
    setSaving(true);
    try {
      const payload = rows.map((r) => ({
        opType: r.opType,
        objId: r.objId || '',
        bhxj: r.bhxj,
        levelMin: r.levelMin,
        levelMax: r.levelMax,
        conditionJson: r.conditionJson,
        matrixJson: r.matrixJson,
        isForceRecall: r.isForceRecall,
        enabled: r.enabled,
        remark: r.remark,
      }));
      await superviseApi.saveConfig(defId, payload);
      message.success('督办设置已保存');
      await load();
    } catch (e: any) {
      message.error(e?.msg || e?.message || '保存督办设置失败');
    } finally {
      setSaving(false);
    }
  };

  const resetAddForm = () => {
    setTypeTab('general');
    setKind('user');
    setObjId(undefined);
    setFieldName('');
    setBhxj(0);
    setLevelMin(undefined);
    setLevelMax(undefined);
    setCondLogic('AND');
    setRules([]);
    setIsForceRecall(false);
    setSelMatrixId(undefined);
    setMatrixFields([]);
    setValueField(undefined);
    setCondRows([]);
  };

  /** 打开弹窗：编辑已有行时回显其配置（含矩阵配置） */
  const openEdit = (row: SupRow) => {
    resetAddForm();
    setEditingRow(row);
    const k = OP_KIND[row.opType] || 'user';
    setKind(k);
    setObjId(row.objId);
    setFieldName(FIELD_KINDS.includes(k) ? row.objId || '' : '');
    setBhxj(row.bhxj ?? 0);
    setLevelMin(row.levelMin);
    setLevelMax(row.levelMax);
    const meta = parseCondMeta(row.conditionJson);
    setCondLogic(meta.logic || 'AND');
    setRules(meta.rules || []);
    setIsForceRecall(row.isForceRecall === 1);
    if (k === 'matrix') {
      setTypeTab('matrix');
      restoreMatrix(row);
    } else if (FIELD_KINDS.includes(k)) {
      setTypeTab('field');
    } else {
      setTypeTab('general');
    }
    setAddOpen(true);
  };

  /** 矩阵字段展示名 */
  const matrixFieldLabel = useCallback(
    (key: string): string => matrixFields.find((f) => f.fieldKey === key)?.displayName || key,
    [matrixFields],
  );

  /** 矩阵条件是否组织型（部门/分部） */
  const isOrgCond = useCallback(
    (key: string): boolean => {
      const bt = matrixFields.find((f) => f.fieldKey === key)?.browserType;
      return bt === 4 || bt === 57 || bt === 164 || bt === 194;
    },
    [matrixFields],
  );

  /** 选择矩阵 → 拉字段 → 初始化结果维度与条件映射行 */
  const onSelectMatrix = async (id: string) => {
    setSelMatrixId(id);
    setValueField(undefined);
    setCondRows([]);
    setMatrixFields([]);
    if (!id) return;
    try {
      const fr: any = await matrixSvc.fields(id);
      const fs: matrixSvc.WfMatrixField[] = Array.isArray(fr?.data) ? fr.data : [];
      setMatrixFields(fs);
      setValueField(fs.find((f) => f.fieldType === 1)?.fieldKey);
      setCondRows(
        fs.filter((f) => f.fieldType === 0).map((f) => ({
          condField: f.fieldKey || '',
          source: 'form' as CondSource,
          bhxj: 0,
        })),
      );
    } catch {
      /* ignore */
    }
  };

  /** 还原已有行的矩阵配置（回显用） */
  const restoreMatrix = (row: SupRow) => {
    const cfg = parseMatrixCfg(row.matrixJson);
    if (!cfg) return;
    setSelMatrixId(cfg.matrixId);
    setValueField(cfg.valueField);
    setCondRows(
      (cfg.conditions || []).map((c) => {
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
  };

  const addRow = () => {
    const needObj = !NO_OBJ_KINDS.includes(kind);
    if (needObj && !FIELD_KINDS.includes(kind) && kind !== 'matrix' && !objId) {
      message.warning('请选择督办者对象');
      return;
    }
    if (FIELD_KINDS.includes(kind) && !fieldName.trim()) {
      message.warning('请填写表单字段名');
      return;
    }
    let obj = '';
    let matrixJson: string | undefined;
    if (FIELD_KINDS.includes(kind)) {
      obj = fieldName.trim();
    } else if (kind === 'matrix') {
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
      obj = selMatrixId;
      matrixJson = JSON.stringify({
        matrixId: selMatrixId,
        valueField,
        conditions: condRows.map(condRowToCond),
      });
    } else if (needObj) {
      obj = String(objId);
    }
    const row: SupRow = {
      rowKey: editingRow?.rowKey || `new_${Date.now()}_${rows.length}`,
      id: editingRow?.id,
      opType: KIND_OP[kind],
      objId: obj,
      bhxj: kind === 'dept' || kind === 'branch' || kind === 'selfDept' ? bhxj : 0,
      levelMin,
      levelMax,
      conditionJson: buildCondJson(condLogic, rules),
      matrixJson,
      isForceRecall: isForceRecall ? 1 : 0,
      enabled: editingRow?.enabled ?? 1,
    };
    if (editingRow) {
      setRows((prev) => prev.map((r) => (r.rowKey === editingRow.rowKey ? row : r)));
      message.success('已更新督办者设置');
    } else {
      setRows((prev) => [...prev, row]);
      message.success('已添加督办者设置');
    }
    setEditingRow(null);
    setAddOpen(false);
    resetAddForm();
  };

  const removeRow = (rowKey: string) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  /** 行的「督办者」展示名：矩阵类型展示矩阵名，字段类展示字段名 */
  const rowTargetName = (row: SupRow): string => {
    if (row.opType === 99) {
      const cfg = parseMatrixCfg(row.matrixJson);
      const mName = (row.objId && matrixNameMap[row.objId]) || row.objId || '未选择矩阵';
      if (!cfg) return mName;
      const conds = (cfg.conditions || [])
        .map((c) => `${c.condField}=${c.wfField}`)
        .join(' 且 ');
      return `${mName}（取：${cfg.valueField}）${conds ? `｜${conds}` : ''}`;
    }
    if (FIELD_KINDS.includes(OP_KIND[row.opType] as SupKind)) {
      return row.objName ? `字段：${row.objId}` : `字段：${row.objId || '-'}`;
    }
    return row.objName || row.objId || '-';
  };

  /** 安全级别展示（E9 列名「级别」） */
  const levelText = (row: SupRow): string => {
    const { levelMin: lo, levelMax: hi } = row;
    if (lo == null && hi == null) return '-';
    if (lo != null && hi != null) return `${lo}-${hi}`;
    return lo != null ? `${lo} 起` : `至 ${hi}`;
  };

  const columns = useMemo(
    () => [
      {
        title: '类型',
        dataIndex: 'opType',
        width: 130,
        render: (v: number) => {
          const k = OP_KIND[v] || 'user';
          return <Tag color="blue">{KIND_LABEL[k]}</Tag>;
        },
      },
      {
        title: '名称',
        dataIndex: 'objName',
        render: (_: unknown, row: SupRow) => rowTargetName(row),
      },
      {
        title: '级别',
        dataIndex: 'levelMin',
        width: 110,
        render: (_: unknown, row: SupRow) => levelText(row),
      },
      {
        title: '条件',
        dataIndex: 'conditionJson',
        render: (_: unknown, row: SupRow) => {
          const meta = parseCondMeta(row.conditionJson);
          if (!meta.rules?.length) return '无条件';
          return condDesc(meta.logic || 'AND', meta.rules);
        },
      },
      {
        title: '允许强制收回',
        dataIndex: 'isForceRecall',
        width: 110,
        render: (v: number) => (v === 1 ? <Tag color="orange">是</Tag> : '否'),
      },
      {
        title: '启用',
        dataIndex: 'enabled',
        width: 80,
        render: (v: number, row: SupRow) => (
          <Switch
            size="small"
            checked={v === 1}
            onChange={(checked) =>
              setRows((prev) => prev.map((r) => (r.rowKey === row.rowKey ? { ...r, enabled: checked ? 1 : 0 } : r)))
            }
          />
        ),
      },
      {
        title: '操作',
        key: 'op',
        width: 130,
        render: (_: unknown, row: SupRow) => (
          <Space size={0}>
            <Button type="link" size="small" onClick={() => openEdit(row)}>
              编辑
            </Button>
            <Button type="link" danger size="small" icon={<DeleteOutlined />} onClick={() => removeRow(row.rowKey)}>
              删除
            </Button>
          </Space>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, matrixNameMap],
  );

  /** 按类型渲染对象选择器（与节点操作者设置同一套浏览按钮类型） */
  const renderPicker = () => {
    switch (kind) {
      case 'user':
        return (
          <PersonOrgField
            browserType={1}
            value={objId}
            onChange={(v) => setObjId(v || undefined)}
            placeholder="选择督办者（人员）"
          />
        );
      case 'dept':
        return (
          <Space size={8}>
            <Select style={{ width: 110 }} value={bhxj} options={BHXJ} onChange={setBhxj} />
            <PersonOrgField
              browserType={2}
              value={objId}
              onChange={(v) => setObjId(v || undefined)}
              placeholder="选择督办者（部门）"
            />
          </Space>
        );
      case 'branch':
        return (
          <Space size={8}>
            <Select style={{ width: 110 }} value={bhxj} options={BHXJ} onChange={setBhxj} />
            <PersonOrgField
              browserType={18}
              value={objId}
              onChange={(v) => setObjId(v || undefined)}
              placeholder="选择督办者（分部）"
            />
          </Space>
        );
      case 'role':
        return (
          <PersonOrgField
            browserType={3}
            value={objId}
            onChange={(v) => setObjId(v || undefined)}
            placeholder="选择督办者（角色）"
          />
        );
      case 'post':
        return (
          <PersonOrgField
            browserType={4}
            value={objId}
            onChange={(v) => setObjId(v || undefined)}
            placeholder="选择督办者（岗位）"
          />
        );
      case 'selfDept':
        return (
          <Space size={8}>
            <Select style={{ width: 110 }} value={bhxj} options={BHXJ} onChange={setBhxj} />
            <span style={{ color: 'var(--th-text-tertiary, #999)' }}>流程发起人所在部门成员</span>
          </Space>
        );
      case 'fieldUser':
      case 'fieldUserLeader':
      case 'fieldDept':
      case 'fieldRole':
        return (
          <Input
            style={{ width: 220 }}
            placeholder="表单字段名（如承办人 / 申请部门）"
            value={fieldName}
            onChange={(e) => setFieldName(e.target.value)}
          />
        );
      default:
        return <span style={{ color: 'var(--th-text-tertiary, #999)' }}>无需选择对象</span>;
    }
  };

  /** 类型选择（E9 三组：通用 / 表单字段 / 矩阵对应） */
  const typeTabs = (
    <Tabs
      activeKey={typeTab}
      onChange={(k) => {
        setTypeTab(k);
        setObjId(undefined);
        setFieldName('');
        setKind(
          k === 'general' ? 'user' : k === 'field' ? 'fieldUser' : 'matrix',
        );
      }}
      items={[
        {
          key: 'general',
          label: '通用',
          children: (
            <Radio.Group
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setObjId(undefined);
              }}
              options={GENERAL_OPTIONS}
            />
          ),
        },
        {
          key: 'field',
          label: '表单字段',
          children: (
            <Radio.Group
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setObjId(undefined);
              }}
              options={FIELD_OPTIONS}
            />
          ),
        },
        {
          key: 'matrix',
          label: '矩阵对应',
          children: (
            <Space direction="vertical" style={{ width: '100%' }} size="middle">
              <Radio.Group
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                options={MATRIX_OPTIONS}
              />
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
                <span style={{ color: 'var(--th-text-secondary, #666)' }}>督办者（结果维度）：</span>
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
              <div>
                <div style={{ marginBottom: 6, color: 'var(--th-text-secondary, #666)' }}>
                  条件（多条件为「并且」关系，按条件取值到矩阵里匹配数据行）：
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
                        options={BHXJ}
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
            </Space>
          ),
        },
      ]}
    />
  );

  return (
    <Spin spinning={loading}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="督办者是流程的「监督人」"
        description={
          <div>
            配置后，流程每推进一步都会按这些规则重新算出督办人，并自动出现在「流程督办」列表里；
            督办人可催办提醒，或代替当前处理人推进流程。
            <br />
            督办者类型与「节点操作者设置」同源，无需手工填写任何实例信息。
          </div>
        }
      />

      <Space style={{ marginBottom: 12 }}>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            setEditingRow(null);
            resetAddForm();
            setAddOpen(true);
          }}
        >
          添加督办者设置
        </Button>
        <Button onClick={load} disabled={loading}>
          刷新
        </Button>
        <Button type="primary" loading={saving} onClick={save}>
          保存督办设置
        </Button>
      </Space>

      <Table
        rowKey="rowKey"
        size="small"
        pagination={false}
        dataSource={rows}
        columns={columns as any}
        locale={{ emptyText: '尚未配置督办者 —— 点击「添加督办者设置」开始配置' }}
      />

      <Modal
        title={editingRow ? '编辑督办者设置' : '添加督办者设置'}
        open={addOpen}
        onCancel={() => {
          setAddOpen(false);
          setEditingRow(null);
          resetAddForm();
        }}
        onOk={addRow}
        okText={editingRow ? '保存' : '添加'}
        cancelText="取消"
        width={900}
        destroyOnHidden
      >
        {typeTabs}
        <div style={{ marginTop: 12, marginBottom: 12 }}>
          {kind === 'matrix' ? (
            <span style={{ color: 'var(--th-text-tertiary, #999)' }}>
              请在「矩阵对应」页签中选择矩阵与结果维度
            </span>
          ) : (
            <Space wrap size={12}>
              {renderPicker()}
              <Space size={4}>
                <span style={{ color: 'var(--th-text-secondary, #666)' }}>安全级别：</span>
                <InputNumber style={{ width: 64 }} min={0} max={100} value={levelMin} onChange={(v) => setLevelMin(v ?? undefined)} />
                <span style={{ color: 'var(--th-text-quaternary, #bbb)' }}>-</span>
                <InputNumber style={{ width: 64 }} min={0} max={100} value={levelMax} onChange={(v) => setLevelMax(v ?? undefined)} />
              </Space>
            </Space>
          )}
        </div>

        <Divider titlePlacement="left" style={{ margin: '16px 0 8px' }}>
          督办条件
        </Divider>
        <Space size={4} style={{ marginBottom: 8 }}>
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
        {rules.map((r, idx) => (
          <Space key={r.rowKey} size={6} style={{ marginBottom: 6 }}>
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
              onClick={() => setRules(rules.filter((x) => x.rowKey !== r.rowKey))}
            />
          </Space>
        ))}
        <div>
          <Button
            size="small"
            type="dashed"
            onClick={() =>
              setRules([...rules, { rowKey: `rule_${Date.now()}_${rules.length}`, field: '', op: 'eq', value: '' }])
            }
          >
            添加条件
          </Button>
        </div>
        <div style={{ color: 'var(--th-text-tertiary, #999)', fontSize: 12, marginTop: 6 }}>
          {condDesc(condLogic, rules)}
        </div>

        <Divider titlePlacement="left" style={{ margin: '16px 0 8px' }}>
          其它
        </Divider>
        <Space size={8}>
          <Checkbox checked={isForceRecall} onChange={(e) => setIsForceRecall(e.target.checked)}>
            允许督办者强制收回流程
          </Checkbox>
        </Space>
      </Modal>
    </Spin>
  );
};

export default SuperviseSetSettings;
