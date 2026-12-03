import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  numberApi,
  numberAbbrApi,
  numberSeqApi,
  numberReservedApi,
  processSetApi,
  saveBpmn,
  type OdocNumber,
  type OdocNumberAbbr,
  type OdocNumberSeq,
  type OdocNumberReserved,
  type OdocProcessSet,
  type WfNodeLink,
} from '@/services/workflow';
import type { FormFieldBrief } from '../LinkInfoPanel';
import { findSequenceFlow, getWfLinkExt, setWfLinkExt } from '../bpmnExtension';
import { getActiveModeler } from '../bpmnModelerHolder';
import { resolveBrowserType } from '@/components/FormMode/fieldTypes';
// 编号组成拖拽排序（与 TableDesign 的表字段拖拽同一套 @dnd-kit 范式）
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { HolderOutlined } from '@ant-design/icons';

const { Paragraph } = Typography;

export interface ProcessNumberSettingsProps {
  defId?: string | number;
  links?: WfNodeLink[];
  nodes?: Array<{ nodeKey?: string; nodeName?: string }>;
  formFields?: FormFieldBrief[];
  onDesignFields?: () => void;
  onSaved?: () => void;
}

type RuleModal = 'compose' | 'serial' | 'start' | 'reserved' | null;
type ComposeType = 'string' | 'year' | 'month' | 'day' | 'serial' | 'field' | 'select' | 'dept' | 'subCompany' | 'supSubCompany';

interface ComposeItem {
  key: string;
  label: string;
  type: ComposeType;
  value?: string;
  fieldId?: string;
  enableCode?: boolean;
  enabled: boolean;
}

interface SerialRule {
  flowIndependent: boolean;
  dateIndependent: boolean;
  dateUnit: 'year' | 'month' | 'day';
  dateField: string;
  struIndependent: boolean;
  struUnit: '' | 'supSubCompany' | 'subCompany' | 'department';
  fieldIndependent: boolean;
  fieldKey: string;
}

interface StartSerial {
  id?: string;
  year: string;
  month: string;
  day: string;
  fieldId: string;
  fieldValue: string;
  subCompanyId: string;
  departmentId: string;
  serial: number;
}

const splitDefIds = (defIds?: string): string[] =>
  (defIds || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * 「选择框字段」可选的字段类型（自有 fieldHtmlType 空间，见 components/FormMode/fieldTypes.ts）：
 * 4=选择框（下拉/单选/复选由 fieldType 细分）、6=复选框。
 * 文本/浏览按钮/附件等字段都不是选择框，不允许作为选择框组成项。
 */
const SELECT_HTML_TYPES = [4, 6];

/** 部门类浏览按钮类型（部门/多部门/分权单部门/分权多部门） */
const DEPT_BROWSER_TYPES = [2, 17, 19, 20];

/** 分部类浏览按钮类型（分部/多分部/分权单分部/分权多分部）；「上级分部」由分部推导，同取此类 */
const SUBCOMPANY_BROWSER_TYPES = [18, 21, 22, 23];

/**
 * 编号组成的拖拽手柄上下文：把 useSortable 的 activator 引用/事件透传给单元格里的手柄。
 * （与 TableDesign 的 DragHandleContext 同思路：手柄在列渲染器里，Hook 只能在行组件里调。）
 */
interface ComposeDragHandleValue {
  setActivatorNodeRef: (node: HTMLElement | null) => void;
  attributes: Record<string, any>;
  listeners?: any;
}
const ComposeDragHandleContext = React.createContext<ComposeDragHandleValue | null>(null);

/** 拖动手柄：只有按住它才能拖动，避免与行内的下拉/输入框冲突。 */
const ComposeDragHandle: React.FC = () => {
  const ctx = React.useContext(ComposeDragHandleContext);
  if (!ctx) {
    return null;
  }
  const { setActivatorNodeRef, attributes, listeners } = ctx;
  return (
    <span
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      title="按住拖动调整顺序"
      style={{ cursor: 'grab', color: '#999', marginRight: 6, touchAction: 'none' }}
    >
      <HolderOutlined />
    </span>
  );
};

/** 可拖拽的编号组成行：拖动时跟随指针位移，其余行按排序策略让位。 */
const SortableComposeRow: React.FC<{ id: string; children: React.ReactNode; [key: string]: any }> = ({
  id,
  children,
  ...rest
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const contextValue: ComposeDragHandleValue = { setActivatorNodeRef, attributes, listeners };

  return (
    <ComposeDragHandleContext.Provider value={contextValue}>
      <tr ref={setNodeRef} {...rest} style={{ ...(rest.style || {}), ...style }}>
        {children}
      </tr>
    </ComposeDragHandleContext.Provider>
  );
};

const pad2 = (n: number) => String(n).padStart(2, '0');

const parseJson = <T,>(text?: string, fallback: T): T => {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

/** 高级设置「流程编号」：按 E9 形态配置，取号由「生成编号出口」在 take 事件触发。 */
const ProcessNumberSettings: React.FC<ProcessNumberSettingsProps> = ({
  defId,
  links,
  nodes,
  formFields,
  onDesignFields,
  onSaved,
}) => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [rules, setRules] = useState<OdocNumber[]>([]);
  const [ruleId, setRuleId] = useState<any>(undefined);
  const [rulePickerOpen, setRulePickerOpen] = useState(false);
  const [newRuleName, setNewRuleName] = useState('');
  const [newRulePrefix, setNewRulePrefix] = useState('');
  const [processSet, setProcessSet] = useState<OdocProcessSet | null>(null);
  const [selectedLinks, setSelectedLinks] = useState<string[]>([]);
  const [ruleModal, setRuleModal] = useState<RuleModal>(null);
  const [reserved, setReserved] = useState<OdocNumberReserved[]>([]);
  const [composeItems, setComposeItems] = useState<ComposeItem[]>([]);
  const [fieldAddOpen, setFieldAddOpen] = useState(false);
  const [addManifestation, setAddManifestation] = useState<'string' | 'browser' | 'select' | 'date'>('string');
  const [addFieldType, setAddFieldType] = useState<'dept' | 'subCompany' | 'supSubCompany' | 'year' | 'month' | 'day'>('dept');
  const [fieldValue, setFieldValue] = useState('');
  const [abbrOpen, setAbbrOpen] = useState(false);
  const [abbrItem, setAbbrItem] = useState<ComposeItem | null>(null);
  const [abbrItems, setAbbrItems] = useState<OdocNumberAbbr[]>([]);
  const [abbrBizKey, setAbbrBizKey] = useState('');
  const [abbrName, setAbbrName] = useState('');
  const [abbrCode, setAbbrCode] = useState('');
  const [serialRule, setSerialRule] = useState<SerialRule>({
    flowIndependent: true,
    dateIndependent: true,
    dateUnit: 'month',
    dateField: '当前月份',
    struIndependent: false,
    struUnit: '',
    fieldIndependent: false,
    fieldKey: '',
  });
  const [startFrom, setStartFrom] = useState('');
  const [startTo, setStartTo] = useState('');
  const [startSerials, setStartSerials] = useState<StartSerial[]>([]);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [reserveSerialText, setReserveSerialText] = useState('');
  const [reserveDescription, setReserveDescription] = useState('');
  const [reservePreview, setReservePreview] = useState<string[]>([]);

  const nodeName = (key?: string) =>
    (nodes || []).find((n) => String(n.nodeKey) === String(key))?.nodeName || key || '-';

  // BPMN 读源下出口 id 常为 -1（多条出口相同），不能用 id 做多选 value。
  const linkKeyOf = (link: WfNodeLink) => `${link.fromNodeKey || ''}→${link.toNodeKey || ''}`;

  const linkOptions = useMemo(
    () => (links || [])
      .filter((l) => l.fromNodeKey && l.toNodeKey)
      .map((l) => ({
        label: `${nodeName(String(l.fromNodeKey))} → ${nodeName(String(l.toNodeKey))}${l.linkName ? `（${l.linkName}）` : ''}`,
        value: linkKeyOf(l),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [links, nodes],
  );

  /**
   * 按「字段类型」生成下拉候选。
   *
   * ⚠️ 组成项的「取值字段」必须与表现形式匹配：
   *   - 选择框字段 → 只能选真正的选择框（fieldHtmlType=4/6）
   *   - 浏览按钮（部门/分部/上级分部）→ 只能选对应类别的浏览按钮（fieldHtmlType=3 + 浏览按钮类型）
   * 否则会出现「把普通文本字段当选择框」的错误配置（E9 侧 manifestation=2 只列选择框字段）。
   */
  const buildFieldOptions = (
    list: FormFieldBrief[] | undefined,
    filter: (f: FormFieldBrief) => boolean,
  ): { label: string; value: string }[] => {
    const byName = new Map<string, { label: string; value: string }>();
    const ordered = [...(list || [])].sort((a, b) =>
      (a.scope === 'main' ? 0 : 1) - (b.scope === 'main' ? 0 : 1));
    ordered.forEach((f) => {
      if (!f.fieldName || byName.has(f.fieldName)) return;
      if (!filter(f)) return;
      byName.set(f.fieldName, {
        label: `${f.fieldLabel || f.fieldName}（${f.fieldName}）`,
        value: f.fieldName,
      });
    });
    return Array.from(byName.values());
  };

  /** 全量字段（仅用于「日期对应字段」等不限类型的场景） */
  const fieldOptions = useMemo(
    () => buildFieldOptions(formFields, () => true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formFields],
  );

  /** 选择框类字段（fieldHtmlType=4 选择框 / 6 复选框） */
  const selectFieldOptions = useMemo(
    () => buildFieldOptions(formFields, (f) => SELECT_HTML_TYPES.includes(Number(f.fieldHtmlType ?? 0))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formFields],
  );

  /** 部门类浏览按钮字段 */
  const deptFieldOptions = useMemo(
    () => buildFieldOptions(
      formFields,
      (f) => Number(f.fieldHtmlType ?? 0) === 3 && DEPT_BROWSER_TYPES.includes(resolveBrowserType(f) ?? 0),
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formFields],
  );

  /** 分部类浏览按钮字段（分部 / 上级分部都用这一组） */
  const subCompanyFieldOptions = useMemo(
    () => buildFieldOptions(
      formFields,
      (f) => Number(f.fieldHtmlType ?? 0) === 3 && SUBCOMPANY_BROWSER_TYPES.includes(resolveBrowserType(f) ?? 0),
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formFields],
  );

  /** 组成项类型 → 可选字段候选（与「取值/内容」列的下拉一致） */
  const composeTypeFieldOptions = (type: ComposeType): { label: string; value: string }[] => {
    if (type === 'select') return selectFieldOptions;
    if (type === 'dept') return deptFieldOptions;
    if (type === 'subCompany' || type === 'supSubCompany') return subCompanyFieldOptions;
    return [];
  };

  /** 「添加组成项」弹窗中，当前表现形式/组成类型对应的候选字段 */
  const addFieldOptions = useMemo((): { label: string; value: string }[] => {
    if (addManifestation === 'select') return selectFieldOptions;
    if (addManifestation === 'browser') {
      return addFieldType === 'dept' ? deptFieldOptions : subCompanyFieldOptions;
    }
    return [];
  }, [addManifestation, addFieldType, selectFieldOptions, deptFieldOptions, subCompanyFieldOptions]);

  const selectedRule = useMemo(
    () => rules.find((r) => String(r.id) === String(ruleId)),
    [rules, ruleId],
  );

  const composePreview = useMemo(() =>
    composeItems.filter((i) => i.enabled).map((i) => {
      if (i.type === 'year') return String(new Date().getFullYear());
      if (i.type === 'month') return pad2(new Date().getMonth() + 1);
      if (i.type === 'day') return pad2(new Date().getDate());
      if (i.type === 'serial') return String(selectedRule?.serial ?? 0);
      return i.value || i.label;
    }).join(''),
  [composeItems, selectedRule]);

  useEffect(() => {
    if (!selectedRule) {
      setComposeItems([]);
      setStartSerials([]);
      return;
    }
    const now = new Date();
    const year = String(now.getFullYear());
    const month = pad2(now.getMonth() + 1);
    const defaults: ComposeItem[] = [
      { key: 'seg_string', label: '字符串1', type: 'string', value: selectedRule.prefix || 'LC', enabled: true },
      { key: 'seg_year', label: '年', type: 'year', value: '当前年份', enabled: true },
      { key: 'seg_month', label: '月', type: 'month', value: '当前月份', enabled: true },
      { key: 'seg_serial', label: '流水号位数', type: 'serial', value: String(selectedRule.digit ?? 4), enabled: true },
    ];
    setComposeItems(parseJson(selectedRule.composeJson, defaults));
    setSerialRule(parseJson(selectedRule.serialRuleJson, {
      flowIndependent: true,
      dateIndependent: true,
      dateUnit: 'month',
      dateField: '当前月份',
      struIndependent: false,
      struUnit: '',
      fieldIndependent: false,
      fieldKey: '',
    }));
    setStartSerials(parseJson(selectedRule.startSerialJson, [{
      year, month, day: '01', fieldId: '', fieldValue: '',
      subCompanyId: '', departmentId: '', serial: 1,
    }]));
  }, [selectedRule?.id]);

  const loadReserved = async (id?: any) => {
    if (id == null) {
      setReserved([]);
      return;
    }
    try {
      const res: any = await numberReservedApi.list(id);
      setReserved((res?.data as OdocNumberReserved[]) || []);
    } catch {
      setReserved([]);
    }
  };

  const loadAbbrs = async (id?: any) => {
    if (id == null) {
      setAbbrItems([]);
      return;
    }
    try {
      const res: any = await numberAbbrApi.list(id);
      setAbbrItems((res?.data as OdocNumberAbbr[]) || []);
    } catch {
      setAbbrItems([]);
    }
  };

  const openAbbrModal = (item: ComposeItem) => {
    setAbbrItem(item);
    setAbbrBizKey(String(item.fieldId || item.value || ''));
    setAbbrName('');
    setAbbrCode('');
    loadAbbrs(selectedRule?.id);
    setAbbrOpen(true);
  };

  const saveAbbr = async () => {
    if (!selectedRule || !abbrItem) return;
    // 业务键默认取「组成项的取值字段名」；选择框可改填「选项值」，机构可改填「部门ID」，
    // 运行期优先按运行值（选项值/机构ID）匹配简称，匹配不到再回退字段名。
    const bizKey = String(abbrBizKey || abbrItem.fieldId || abbrItem.value || '').trim();
    if (!bizKey) {
      message.warning('请先为该组成项配置字段或取值');
      return;
    }
    const res: any = await numberAbbrApi.save({
      numberId: selectedRule.id,
      abbrType: abbrItem.type,
      bizKey,
      name: abbrName,
      code: abbrCode,
      enabled: 1,
    });
    if (res && res.success === false) throw new Error(res.msg || '保存简称失败');
    message.success('简称配置已保存');
    await loadAbbrs(selectedRule.id);
    setAbbrName('');
    setAbbrCode('');
  };

  const removeAbbr = async (id: any) => {
    const res: any = await numberAbbrApi.remove(id);
    if (res && res.success === false) { message.error(res.msg || '删除失败'); return; }
    await loadAbbrs(selectedRule?.id);
  };

  const load = async () => {
    if (defId == null) {
      setRules([]);
      setProcessSet(null);
      return;
    }
    setLoading(true);
    try {
      const [ruleRes, setRes]: any[] = await Promise.all([
        numberApi.rules().catch(() => null),
        processSetApi.get(defId).catch(() => null),
      ]);
      const list: OdocNumber[] = ruleRes?.data || [];
      const cfg: OdocProcessSet | null = setRes?.data || null;
      setRules(list);
      setProcessSet(cfg);
      const defKey = String(defId);
      const bound = list.find((r) => splitDefIds(r.defIds).includes(defKey));
      setRuleId(bound?.id);
      setEnabled(!!cfg?.numberFieldKey);
      form.setFieldsValue({ numberFieldKey: cfg?.numberFieldKey });
      setSelectedLinks((links || [])
        .filter((l) => String(l.numberRule) === '1')
        .map(linkKeyOf));
      if (bound?.id) await loadReserved(bound.id);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defId, links]);

  const ensureRuleBinding = async () => {
    const rule = rules.find((r) => String(r.id) === String(ruleId));
    if (!rule) {
      message.error('请选择编号规则');
      return null;
    }
    const defKey = String(defId);
    if (splitDefIds(rule.defIds).includes(defKey)) return rule;
    const copied: OdocNumber = {
      ...rule,
      id: undefined,
      defIds: [...splitDefIds(rule.defIds), defKey].join(','),
      typeName: `${rule.typeName || '编号规则'}（本流程）`,
    };
    const res: any = await numberApi.createRule(copied);
    if (res?.data?.id) {
      setRules((prev) => [...prev, res.data]);
      setRuleId(res.data.id);
      return res.data as OdocNumber;
    }
    return rule;
  };

  const createNewRule = async () => {
    if (defId == null) {
      message.error('请先保存流程定义');
      return;
    }
    const rule: OdocNumber = {
      typeName: newRuleName.trim() || `流程编号规则_${defId}`,
      prefix: newRulePrefix.trim() || 'LC',
      showYear: 1,
      yearPre: '〔',
      yearEnd: '〕',
      serialPre: '',
      serial: 0,
      digit: 4,
      fillZero: 1,
      yearReset: 1,
      defIds: String(defId),
      isOpen: 1,
    };
    try {
      const res: any = await numberApi.createRule(rule);
      if (!res?.data?.id) throw new Error(res?.msg || '新建编号规则失败');
      setRules((prev) => [...prev, res.data]);
      setRuleId(res.data.id);
      setNewRuleName('');
      setNewRulePrefix('');
      setRulePickerOpen(false);
      message.success('已新建并绑定流程编号规则');
    } catch (e: any) {
      message.error(e?.msg || e?.message || '新建编号规则失败');
    }
  };

  const saveLinkFlags = async (selected: string[]) => {
    if (!defId) return;
    const modeler = getActiveModeler();
    if (!modeler) throw new Error('画布未就绪，无法保存生成编号出口');
    const chosen = new Set(selected.map(String));
    for (const link of links || []) {
      const flow = findSequenceFlow(modeler, String(link.fromNodeKey), String(link.toNodeKey));
      if (!flow) continue;
      const ext = getWfLinkExt(flow) || {};
      setWfLinkExt(modeler, flow, { ...ext, numberRule: chosen.has(linkKeyOf(link)) ? '1' : '' });
    }
    const { xml } = await modeler.saveXML({ format: true });
    const res: any = await saveBpmn(defId, xml);
    if (res && res.success === false) throw new Error(res.msg || '保存出口编号开关失败');
  };

  const handleSave = async () => {
    if (defId == null) {
      message.error('请先保存流程定义');
      return;
    }
    const v = await form.validateFields();
    if (enabled && !selectedLinks.length) {
      message.error('请选择生成编号出口');
      return;
    }
    setSaving(true);
    try {
      if (enabled) await ensureRuleBinding();
      await saveLinkFlags(enabled ? selectedLinks : []);
      const sealConfig = String(processSet?.sealConfig ?? '').trim();
      await processSetApi.save({
        ...(processSet || {}),
        defId,
        numberFieldKey: enabled ? v.numberFieldKey : '',
        finalizeNodeKey: '',
        sealConfig: sealConfig || undefined,
      });
      message.success('流程编号配置已保存');
      onSaved?.();
      await load();
    } catch (e: any) {
      message.error(e?.msg || e?.message || '保存流程编号配置失败');
    } finally {
      setSaving(false);
    }
  };

  const saveRuleExtras = async () => {
    if (!selectedRule) return;
    const patch: OdocNumber = {
      ...selectedRule,
      composeJson: JSON.stringify(composeItems),
      serialRuleJson: JSON.stringify(serialRule),
      startSerialJson: JSON.stringify(startSerials),
    };
    const res: any = await numberApi.updateRule(patch);
    if (res && res.success === false) throw new Error(res.msg || '保存编号规则失败');
    setRules((prev) => prev.map((r) => (String(r.id) === String(patch.id) ? patch : r)));
    message.success('编号规则已保存');
    setRuleModal(null);
  };

  const openRulePicker = () => {
    if (!enabled) {
      message.warning('请先开启「启用流程编号」');
      return;
    }
    setRulePickerOpen(true);
  };

  const openRuleModal = (type: Exclude<RuleModal, null>) => {
    if (!enabled) {
      message.warning('请先开启「启用流程编号」');
      return;
    }
    if (!selectedRule) {
      setRulePickerOpen(true);
      return;
    }
    if (type === 'reserved') loadReserved(selectedRule.id);
    if (type === 'start' && selectedRule.id) {
      numberSeqApi.list(selectedRule.id).then((res: any) => {
        const list = (res?.data as OdocNumberSeq[]) || [];
        setStartSerials(list.map((s) => ({
          id: s.id,
          year: String(s.yearId ?? ''),
          month: String(s.monthId ?? ''),
          day: String(s.dayId ?? ''),
          fieldId: s.fieldId && String(s.fieldId) !== '-1' ? String(s.fieldId) : '',
          fieldValue: s.fieldValue && s.fieldValue !== '-1' ? s.fieldValue : '',
          subCompanyId: s.subCompanyId && String(s.subCompanyId) !== '-1' ? String(s.subCompanyId) : '',
          departmentId: s.departmentId && String(s.departmentId) !== '-1' ? String(s.departmentId) : '',
          serial: s.serial ?? 1,
        })));
      }).catch(() => setStartSerials([]));
    }
    setRuleModal(type);
  };

  const moveCompose = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= composeItems.length) return;
    setComposeItems((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  // 拖拽传感器：distance 约束避免点击行内控件时被误判为拖拽
  const composeSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** 拖拽结束：按落点重排组成项（组成项顺序即编号拼接顺序） */
  const handleComposeDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setComposeItems((prev) => {
      const oldIndex = prev.findIndex((i) => i.key === active.id);
      const newIndex = prev.findIndex((i) => i.key === over.id);
      if (oldIndex === -1 || newIndex === -1) return prev;
      return arrayMove(prev, oldIndex, newIndex);
    });
  };

  const addComposeField = () => {
    let type: ComposeType;
    let label: string;
    let value = fieldValue;
    let fieldId: string | undefined;
    if (addManifestation === 'string') {
      type = 'string';
      label = `字符串${composeItems.filter((i) => i.type === 'string').length + 1}`;
      value = fieldValue || label;
    } else if (addManifestation === 'browser') {
      type = addFieldType;
      label = addFieldType === 'dept' ? '部门' : addFieldType === 'subCompany' ? '分部' : '上级分部';
      fieldId = fieldValue;
    } else if (addManifestation === 'select') {
      type = 'select';
      label = addFieldOptions.find((o) => o.value === fieldValue)?.label || '选择框字段';
      fieldId = fieldValue;
    } else {
      type = addFieldType;
      label = addFieldType === 'year' ? '年' : addFieldType === 'month' ? '月' : '日';
      value = label;
    }
    if (addManifestation === 'select' || addManifestation === 'browser') {
      // 取值字段必须与表现形式匹配（选择框字段 / 部门·分部类浏览按钮）
      if (!addFieldOptions.some((o) => o.value === fieldValue)) {
        message.warning(
          addManifestation === 'select'
            ? '请选择当前表单中的选择框字段'
            : '请选择当前表单中的部门/分部类浏览按钮字段',
        );
        return;
      }
    }
    if (!value && !fieldId) {
      message.warning('请选择或填写取值字段');
      return;
    }
    setComposeItems((prev) => [...prev, {
      key: `seg_${Date.now()}`,
      label,
      type,
      value,
      fieldId,
      enableCode: false,
      enabled: true,
    }]);
    setFieldAddOpen(false);
    setFieldValue('');
  };

  const generateStartSerials = () => {
    if (!startFrom || !startTo || startFrom > startTo) {
      message.warning('请填写正确的起止范围');
      return;
    }
    const rowKey = (s: StartSerial) => `${s.year}-${s.month}-${s.day}-${s.fieldValue}-${s.subCompanyId}-${s.departmentId}`;
    const old = new Map(startSerials.map((s) => [rowKey(s), s.serial]));
    const rows: StartSerial[] = [];
    const base = {
      fieldId: serialRule.fieldIndependent ? serialRule.fieldKey : '',
      fieldValue: '',
      subCompanyId: serialRule.struIndependent && serialRule.struUnit === 'subCompany' ? startFrom : '',
      departmentId: serialRule.struIndependent && serialRule.struUnit === 'department' ? startFrom : '',
    };
    const push = (year: number, month: number, day: number) => {
      const row: StartSerial = {
        ...base,
        year: String(year),
        month: pad2(month),
        day: pad2(day),
        serial: 1,
      };
      row.serial = old.get(rowKey(row)) ?? 1;
      rows.push(row);
    };
    if (serialRule.dateUnit === 'year') {
      for (let y = Number(startFrom); y <= Number(startTo); y += 1) push(y, 1, 1);
    } else if (serialRule.dateUnit === 'day') {
      const from = new Date(`${startFrom}T00:00:00Z`);
      const to = new Date(`${startTo}T00:00:00Z`);
      for (let t = from.getTime(); t <= to.getTime(); t += 86400000) {
        const d = new Date(t);
        push(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      }
    } else {
      let [y, m] = startFrom.split('-').map(Number);
      const [ey, em] = startTo.split('-').map(Number);
      while (y < ey || (y === ey && m <= em)) {
        push(y, m, 1);
        m += 1;
        if (m > 12) { y += 1; m = 1; }
      }
    }
    setStartSerials(rows);
  };

  const saveStartSerialRows = async () => {
    if (!selectedRule) return;
    await saveRuleExtras();
    const payload: OdocNumberSeq[] = startSerials.map((s) => ({
      id: s.id,
      numberId: selectedRule.id,
      defId: -1,
      formId: -1,
      yearId: Number(s.year) || -1,
      monthId: Number(s.month) || -1,
      dayId: Number(s.day) || -1,
      fieldId: s.fieldId ? Number(s.fieldId) : -1,
      fieldValue: s.fieldValue || '-1',
      subCompanyId: s.subCompanyId ? Number(s.subCompanyId) : -1,
      departmentId: s.departmentId ? Number(s.departmentId) : -1,
      serial: s.serial,
    }));
    const res: any = await numberSeqApi.save(payload);
    if (res && res.success === false) throw new Error(res.msg || '保存起始编号失败');
    const listRes: any = await numberSeqApi.list(selectedRule.id);
    const list = (listRes?.data as OdocNumberSeq[]) || [];
    setStartSerials(list.map((s) => ({
      id: s.id,
      year: String(s.yearId ?? ''),
      month: String(s.monthId ?? ''),
      day: String(s.dayId ?? ''),
      fieldId: s.fieldId && String(s.fieldId) !== '-1' ? String(s.fieldId) : '',
      fieldValue: s.fieldValue && s.fieldValue !== '-1' ? s.fieldValue : '',
      subCompanyId: s.subCompanyId && String(s.subCompanyId) !== '-1' ? String(s.subCompanyId) : '',
      departmentId: s.departmentId && String(s.departmentId) !== '-1' ? String(s.departmentId) : '',
      serial: s.serial ?? 1,
    })));
    message.success('起始编号已保存');
    setRuleModal(null);
  };

  const previewReserveNumbers = async () => {
    if (!selectedRule || !reserveSerialText.trim()) {
      message.warning('请先填写预留流水号');
      return;
    }
    try {
      const res: any = await numberReservedApi.preview(selectedRule.id, reserveSerialText);
      setReservePreview((res?.data as string[]) || []);
    } catch (e: any) {
      message.error(e?.msg || '预览失败');
    }
  };

  const reserveNumbers = async () => {
    if (!selectedRule) return;
    const serials: number[] = [];
    reserveSerialText.split(/[,，\s]+/).filter(Boolean).forEach((token) => {
      const range = token.match(/^(\d+)-(\d+)$/);
      if (range) {
        const from = Number(range[1]);
        const to = Number(range[2]);
        for (let n = from; n <= to; n += 1) serials.push(n);
        return;
      }
      const n = Number(token);
      if (Number.isInteger(n) && n > 0) serials.push(n);
    });
    if (!serials.length) {
      message.warning('请填写预留流水号，如 5,6-10,23');
      return;
    }
    try {
      for (const s of serials) {
        const res: any = await numberReservedApi.reserve(selectedRule.id, s, s, undefined, reserveDescription);
        if (res && res.success === false) throw new Error(res.msg || '预留失败');
      }
      message.success('已预留流水号');
      setReserveOpen(false);
      setReserveSerialText('');
      setReserveDescription('');
      await loadReserved(selectedRule.id);
    } catch (e: any) {
      message.error(e?.msg || '预留失败');
    }
  };

  return (
    <Spin spinning={loading}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="流程编号是流程通用能力"
        description={
          <Paragraph style={{ marginBottom: 0 }}>
            编号规则可在本页新建或绑定；这里指定编号字段与生成编号出口。流程真正走过勾选的出口时才编号，已有值的字段不会重复覆盖。
          </Paragraph>
        }
      />

      <Form form={form} name="wfProcessNumber" layout="horizontal" labelCol={{ span: 4 }} wrapperCol={{ span: 18 }}>
        <Form.Item label="启用流程编号">
          <Switch checked={enabled} onChange={setEnabled} />
        </Form.Item>
        <Form.Item name="numberFieldKey" label="编号字段" rules={[{ required: enabled, message: '请选择编号字段' }]}>
          <Space.Compact style={{ width: '100%' }}>
            <Select
              showSearch
              allowClear
              optionFilterProp="label"
              style={{ width: 420 }}
              disabled={!enabled}
              placeholder="选择表单字段"
              options={fieldOptions}
            />
            <Button
              disabled={!enabled}
              title="打开表单字段设计器新增字段"
              onClick={() => (onDesignFields ? onDesignFields() : message.warning('当前页面无法打开字段设计器'))}
            >
              +
            </Button>
          </Space.Compact>
        </Form.Item>
        <Form.Item label="生成编号出口" required={enabled}>
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            style={{ width: 420 }}
            disabled={!enabled}
            placeholder="选择流程出口"
            value={selectedLinks}
            onChange={setSelectedLinks}
            options={linkOptions}
          />
        </Form.Item>
        <Form.Item label="编号设置">
          <Space size={12} wrap>
            <Button type="link" style={{ padding: 0 }} disabled={!enabled} onClick={() => openRulePicker()}>绑定编号规则</Button>
            {(['compose', 'serial', 'start', 'reserved'] as const).map((key) => (
              <Button key={key} type="link" style={{ padding: 0 }} disabled={!enabled} onClick={() => openRuleModal(key)}>
                {key === 'compose' ? '编号组成' : key === 'serial' ? '流水规则' : key === 'start' ? '起始编号' : '预留编号'}
              </Button>
            ))}
          </Space>
          <div style={{ marginTop: 2, fontSize: 12, color: 'var(--th-text-tertiary, #999)' }}>
            {!enabled
              ? '请先开启「启用流程编号」，再配置编号规则'
              : `当前规则：${selectedRule?.typeName || (rules.length ? '未绑定（点击“绑定编号规则”选择已启用规则）' : '暂无已启用的编号规则')}`}
          </div>
        </Form.Item>
      </Form>

      <div style={{ marginTop: 8, textAlign: 'right' }}>
        <Space>
          <Button onClick={load} disabled={loading}>刷新</Button>
          <Button type="primary" loading={saving} onClick={handleSave}>保存流程编号配置</Button>
        </Space>
      </div>

      <Modal
        title="绑定编号规则"
        open={rulePickerOpen}
        onCancel={() => setRulePickerOpen(false)}
        footer={[
          <Button key="cancel" onClick={() => setRulePickerOpen(false)}>取消</Button>,
          <Button key="create" onClick={createNewRule}>新建通用编号规则</Button>,
          <Button key="ok" type="primary" onClick={() => {
            if (!ruleId) { message.warning('请选择一条已启用的编号规则'); return; }
            setRulePickerOpen(false);
          }}>确定</Button>,
        ]}
      >
        <Paragraph type="secondary">可直接新建通用流程编号规则，或选择下方已有规则。</Paragraph>
        <Space style={{ width: '100%', marginBottom: 10 }}>
          <Input style={{ width: 260 }} placeholder="新规则名称，如：流程编号规则" value={newRuleName} onChange={(e) => setNewRuleName(e.target.value)} />
          <Input style={{ width: 150 }} placeholder="代字，如 LC" value={newRulePrefix} onChange={(e) => setNewRulePrefix(e.target.value)} />
        </Space>
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder={rules.length ? '选择已有编号规则' : '暂无已启用的编号规则'}
          value={ruleId}
          onChange={setRuleId}
          options={rules.map((r) => ({
            label: `${r.typeName || '未命名规则'}（${r.prefix || '无代字'}）${r.defIds ? `·已绑定 ${r.defIds}` : '·全局'}`,
            value: r.id,
          }))}
        />
      </Modal>

      <Modal
        title="编号组成"
        open={ruleModal === 'compose'}
        width={900}
        onCancel={() => setRuleModal(null)}
        onOk={saveRuleExtras}
      >
        <div style={{ marginBottom: 8 }}>
          <Checkbox
            checked={composeItems.length > 0 && composeItems.every((i) => i.enabled)}
            indeterminate={composeItems.some((i) => i.enabled) && !composeItems.every((i) => i.enabled)}
            onChange={(e) => setComposeItems((prev) => prev.map((i) => ({ ...i, enabled: e.target.checked })))}
          >
            全选
          </Checkbox>
          <Button size="small" style={{ marginLeft: 12 }} onClick={() => setFieldAddOpen(true)}>+</Button>
          <span style={{ marginLeft: 12, color: '#999' }}>按住 ⋮⋮ 拖动可调整组成项顺序</span>
        </div>
        <DndContext sensors={composeSensors} collisionDetection={closestCenter} onDragEnd={handleComposeDragEnd}>
          <SortableContext items={composeItems.map((i) => i.key)} strategy={verticalListSortingStrategy}>
            <Table
              rowKey="key"
              size="small"
              pagination={false}
              dataSource={composeItems}
              components={{
                body: {
                  row: (props: any) => {
                    const rowKey = props['data-row-key'];
                    const item = composeItems.find((i) => i.key === rowKey);
                    if (!item) return <tr {...props} />;
                    // ⚠️ 必须把 rc-table 传来的其余 props（className/style/onClick）一并透传，
                    //    否则行会丢掉 ant-table-row 等样式类，hover/选中态失效
                    return <SortableComposeRow id={item.key} {...props} />;
                  },
                },
              }}
              columns={[
                {
                  title: '', width: 40,
                  render: (_, r) => (
                    <Checkbox checked={r.enabled} onChange={(e) => setComposeItems((prev) => prev.map((i) => i.key === r.key ? { ...i, enabled: e.target.checked } : i))} />
                  ),
                },
                {
                  title: '', width: 60,
                  render: (_, __, index) => (
                    <Space size={0}>
                      <Button type="text" size="small" onClick={() => moveCompose(index, -1)}>↑</Button>
                      <Button type="text" size="small" onClick={() => moveCompose(index, 1)}>↓</Button>
                    </Space>
                  ),
                },
                {
                  title: '组成项', dataIndex: 'label', width: 150,
                  render: (v: string) => (
                    <span>
                      <ComposeDragHandle />
                      {v}
                    </span>
                  ),
                },
                {
                  title: '取值/内容',
                  render: (_, r) => {
                    if (r.type === 'year' || r.type === 'month' || r.type === 'day') {
                      const text = r.type === 'year' ? '当前年份' : r.type === 'month' ? '当前月份' : '当前日期';
                      return <Select size="small" style={{ width: 220 }} value={r.value || text} options={[{ label: text, value: text }]} onChange={(v) => setComposeItems((prev) => prev.map((i) => i.key === r.key ? { ...i, value: v } : i))} />;
                    }
                    if (r.type === 'serial') return <InputNumber size="small" min={1} max={10} value={Number(r.value || 4)} onChange={(v) => setComposeItems((prev) => prev.map((i) => i.key === r.key ? { ...i, value: String(v ?? 4) } : i))} />;
                    if (r.type === 'select' || r.type === 'dept' || r.type === 'subCompany' || r.type === 'supSubCompany') {
                      const candidates = composeTypeFieldOptions(r.type);
                      return (
                        <Space size={4}>
                          <Select
                            size="small"
                            showSearch
                            optionFilterProp="label"
                            style={{ width: 200 }}
                            placeholder={candidates.length ? '选择字段' : '当前表单无可用字段'}
                            value={r.fieldId || r.value}
                            onChange={(v) => setComposeItems((prev) => prev.map((i) => i.key === r.key ? { ...i, fieldId: v, value: v } : i))}
                            options={candidates}
                          />
                          <Switch size="small" checked={!!r.enableCode} checkedChildren="编码" unCheckedChildren="简称" onChange={(v) => setComposeItems((prev) => prev.map((i) => i.key === r.key ? { ...i, enableCode: v } : i))} />
                        </Space>
                      );
                    }
                    return <Input size="small" style={{ width: 220 }} value={r.value || ''} onChange={(e) => setComposeItems((prev) => prev.map((i) => i.key === r.key ? { ...i, value: e.target.value } : i))} />;
                  },
                },
                {
                  title: '操作', width: 160,
                  render: (_, r) => (
                    <Space size={0}>
                      {['select', 'dept', 'subCompany', 'supSubCompany'].includes(r.type)
                        ? <Button type="link" size="small" onClick={() => openAbbrModal(r)}>更多设置</Button>
                        : null}
                      <Button type="link" danger size="small" onClick={() => setComposeItems((prev) => prev.filter((i) => i.key !== r.key))}>删除</Button>
                    </Space>
                  ),
                },
              ]}
            />
          </SortableContext>
        </DndContext>
        <div style={{ marginTop: 16 }}>
          <div style={{ marginBottom: 6 }}>预览</div>
          <table style={{ borderCollapse: 'collapse', width: 520 }}>
            <tbody>
              <tr>
                {composeItems.filter((i) => i.enabled).map((i) => <th key={i.key} style={{ border: '1px solid #91caff', background: '#e6f4ff', padding: 6 }}>{i.label}</th>)}
              </tr>
              <tr>
                {composeItems.filter((i) => i.enabled).map((i) => <td key={i.key} style={{ border: '1px solid #91caff', color: '#ff4d4f', padding: 6 }}>{i.type === 'year' ? new Date().getFullYear() : i.type === 'month' ? pad2(new Date().getMonth() + 1) : i.type === 'day' ? pad2(new Date().getDate()) : i.type === 'serial' ? (selectedRule?.serial ?? 0) : i.value}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
      </Modal>

      <Modal title="添加组成项" open={fieldAddOpen} onCancel={() => setFieldAddOpen(false)} onOk={addComposeField}>
        <Form.Item label="表现形式">
          <Select
            style={{ width: '100%' }}
            value={addManifestation}
            onChange={(v) => {
              setAddManifestation(v);
              setFieldValue('');
            }}
            options={[
              { label: '字符串', value: 'string' },
              { label: '浏览按钮（部门/分部/上级分部）', value: 'browser' },
              { label: '选择框字段', value: 'select' },
              { label: '日期（年/月/日）', value: 'date' },
            ]}
          />
        </Form.Item>
        {addManifestation === 'browser' && (
          <Form.Item label="组成类型">
            <Select
              style={{ width: '100%' }}
              value={addFieldType === 'year' || addFieldType === 'month' || addFieldType === 'day' ? 'dept' : addFieldType}
              onChange={(v) => setAddFieldType(v)}
              options={[
                { label: '部门', value: 'dept' },
                { label: '分部', value: 'subCompany' },
                { label: '上级分部', value: 'supSubCompany' },
              ]}
            />
          </Form.Item>
        )}
        {addManifestation === 'date' && (
          <Form.Item label="日期组成">
            <Select
              style={{ width: '100%' }}
              value={['year', 'month', 'day'].includes(addFieldType) ? addFieldType : 'year'}
              onChange={(v) => setAddFieldType(v)}
              options={[
                { label: '年', value: 'year' },
                { label: '月', value: 'month' },
                { label: '日', value: 'day' },
              ]}
            />
          </Form.Item>
        )}
        {addManifestation === 'string' ? (
          <Form.Item label="字符串内容">
            <Input value={fieldValue} onChange={(e) => setFieldValue(e.target.value)} placeholder="固定字符串，如 CLSQ" />
          </Form.Item>
        ) : addManifestation === 'date' ? null : (
          <>
            {addFieldOptions.length === 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message={addManifestation === 'select' ? '当前表单没有选择框字段' : '当前表单没有部门/分部类浏览按钮字段'}
                description="请先在「表单设计」中新增该类型字段，再回到此处配置编号组成。"
              />
            )}
            <Form.Item label="取值字段">
              <Select
                style={{ width: '100%' }}
                showSearch
                optionFilterProp="label"
                value={fieldValue || undefined}
                onChange={setFieldValue}
                options={addFieldOptions}
                placeholder={addManifestation === 'select' ? '选择表单中的选择框字段' : '选择表单中的部门/分部字段'}
                notFoundContent={addManifestation === 'select' ? '当前表单没有选择框字段' : '当前表单没有对应的浏览按钮字段'}
              />
            </Form.Item>
          </>
        )}
      </Modal>

      <Modal title="流水规则" open={ruleModal === 'serial'} onCancel={() => setRuleModal(null)} onOk={saveRuleExtras} width={720}>
        <Form.Item label="流程单独流水">
          <Switch checked={serialRule.flowIndependent} onChange={(v) => setSerialRule({ ...serialRule, flowIndependent: v })} />
        </Form.Item>
        <Space align="center" wrap>
          <Form.Item label="日期单独流水" style={{ marginBottom: 0 }}>
            <Switch checked={serialRule.dateIndependent} onChange={(v) => setSerialRule({ ...serialRule, dateIndependent: v })} />
          </Form.Item>
          <Radio.Group value={serialRule.dateUnit} onChange={(e) => setSerialRule({ ...serialRule, dateUnit: e.target.value })}>
            <Radio.Button value="year">年</Radio.Button>
            <Radio.Button value="month">月</Radio.Button>
            <Radio.Button value="day">日</Radio.Button>
          </Radio.Group>
          <Select
            style={{ width: 180 }}
            value={serialRule.dateField}
            onChange={(v) => setSerialRule({ ...serialRule, dateField: v })}
            options={[{ label: '当前年份', value: '当前年份' }, { label: '当前月份', value: '当前月份' }, { label: '当前日期', value: '当前日期' }, ...fieldOptions]}
          />
        </Space>
        <Form.Item label="机构单独流水">
          <Switch checked={serialRule.struIndependent} onChange={(v) => setSerialRule({ ...serialRule, struIndependent: v })} />
        </Form.Item>
        {serialRule.struIndependent && (
          <Form.Item label="机构粒度">
            <Select
              style={{ width: 240 }}
              value={serialRule.struUnit || undefined}
              onChange={(v) => setSerialRule({ ...serialRule, struUnit: v })}
              options={[
                { label: '上级分部', value: 'supSubCompany' },
                { label: '分部', value: 'subCompany' },
                { label: '部门', value: 'department' },
              ]}
            />
          </Form.Item>
        )}
        <Form.Item label="选择框字段单独流水">
          <Switch checked={serialRule.fieldIndependent} onChange={(v) => setSerialRule({ ...serialRule, fieldIndependent: v })} />
        </Form.Item>
        {serialRule.fieldIndependent && (
          <Form.Item label="对应选择框字段">
            <Select
              style={{ width: 300 }}
              showSearch
              optionFilterProp="label"
              value={serialRule.fieldKey || undefined}
              onChange={(v) => setSerialRule({ ...serialRule, fieldKey: v })}
              options={selectFieldOptions}
              placeholder={selectFieldOptions.length ? '选择表单中的选择框字段' : '当前表单没有选择框字段'}
              notFoundContent="当前表单没有选择框字段"
            />
          </Form.Item>
        )}
      </Modal>

      <Modal title="起始编号" open={ruleModal === 'start'} width={900} onCancel={() => setRuleModal(null)} onOk={saveStartSerialRows}>
        <Space style={{ marginBottom: 12 }}>
          <Input
            placeholder={serialRule.dateUnit === 'year' ? '起始年，如 2026' : serialRule.dateUnit === 'day' ? '起始日，如 2026-12-01' : '起始月，如 2026-01'}
            value={startFrom}
            onChange={(e) => setStartFrom(e.target.value)}
            style={{ width: 190 }}
          />
          <span>—</span>
          <Input
            placeholder={serialRule.dateUnit === 'year' ? '2026' : serialRule.dateUnit === 'day' ? '2026-12-31' : '2026-12'}
            value={startTo}
            onChange={(e) => setStartTo(e.target.value)}
            style={{ width: 190 }}
          />
          <Button onClick={generateStartSerials}>生成</Button>
        </Space>
        <Table
          rowKey={(r) => `${r.year}-${r.month}-${r.day}-${r.fieldValue}-${r.subCompanyId}-${r.departmentId}`}
          size="small"
          pagination={{ pageSize: 10 }}
          dataSource={startSerials}
          columns={[
            { title: '年份', dataIndex: 'year', width: 90 },
            ...(serialRule.dateUnit !== 'year' ? [{ title: '月份', dataIndex: 'month', width: 80 }] : []),
            ...(serialRule.dateUnit === 'day' ? [{ title: '日', dataIndex: 'day', width: 70 }] : []),
            ...(serialRule.fieldIndependent ? [{ title: '选择框值', dataIndex: 'fieldValue', width: 120 }] : []),
            ...(serialRule.struIndependent && serialRule.struUnit === 'subCompany' ? [{ title: '分部', dataIndex: 'subCompanyId', width: 120 }] : []),
            ...(serialRule.struIndependent && serialRule.struUnit === 'department' ? [{ title: '部门', dataIndex: 'departmentId', width: 120 }] : []),
            {
              title: '起始编号',
              dataIndex: 'serial',
              render: (v, r) => (
                <InputNumber
                  min={1}
                  value={v}
                  onChange={(n) => setStartSerials((prev) => prev.map((x) => (
                    x.year === r.year && x.month === r.month && x.day === r.day
                      && x.fieldValue === r.fieldValue && x.subCompanyId === r.subCompanyId
                      && x.departmentId === r.departmentId
                      ? { ...x, serial: n ?? 1 }
                      : x
                  )))}
                />
              ),
            },
          ]}
        />
      </Modal>

      <Modal title="预留编号" open={ruleModal === 'reserved'} width={760} onCancel={() => setRuleModal(null)} footer={[
        <Button key="close" onClick={() => setRuleModal(null)}>关闭</Button>,
        <Button key="new" type="primary" onClick={() => setReserveOpen(true)}>新建预留编号</Button>,
      ]}>
        <Table<OdocNumberReserved>
          rowKey="id"
          size="small"
          pagination={{ pageSize: 10 }}
          dataSource={reserved}
          columns={[
            { title: '预留流水', dataIndex: 'serial', width: 110 },
            { title: '说明', dataIndex: 'description', render: (v: string) => v || '-' },
            { title: '到期', dataIndex: 'expireTime', render: (v: string) => v || '永久' },
            {
              title: '操作', width: 80,
              render: (_, r) => <Button type="link" danger onClick={async () => {
                const res: any = await numberReservedApi.release(r.id);
                if (res && res.success === false) { message.error(res.msg || '释放失败'); return; }
                await loadReserved(selectedRule?.id);
              }}>释放</Button>,
            },
          ]}
        />
      </Modal>

      <Modal title="新建预留编号" open={reserveOpen} onCancel={() => setReserveOpen(false)} onOk={reserveNumbers} width={720}>
        <Paragraph type="secondary">编号组成：{composePreview || '-'}</Paragraph>
        <Form.Item label="当前流水号"><Input value={String(selectedRule?.serial ?? 0)} readOnly /></Form.Item>
        <Form.Item label="预留流水号" rules={[{ required: true }]}>
          <Space.Compact style={{ width: '100%' }}>
            <Input placeholder="格式：5,6-10,23,34,37,45" value={reserveSerialText} onChange={(e) => setReserveSerialText(e.target.value)} />
            <Button onClick={previewReserveNumbers}>预览</Button>
          </Space.Compact>
        </Form.Item>
        {reservePreview.length > 0 && (
          <Form.Item label="编号预览">
            <Space wrap>
              {Array.from(new Set(reservePreview)).map((number) => <Tag key={number} color="blue">{number}</Tag>)}
            </Space>
          </Form.Item>
        )}
        <Form.Item label="描述"><Input.TextArea rows={3} value={reserveDescription} onChange={(e) => setReserveDescription(e.target.value)} /></Form.Item>
      </Modal>

      <Modal
        title={`更多设置：${abbrItem?.label || '组成项'}`}
        open={abbrOpen}
        onCancel={() => setAbbrOpen(false)}
        footer={[
          <Button key="close" onClick={() => setAbbrOpen(false)}>关闭</Button>,
          <Button key="save" type="primary" onClick={saveAbbr}>保存</Button>,
        ]}
        width={720}
      >
        <Paragraph type="secondary">为该组成项配置简称或编码；运行时按组成项的“简称/编码”开关取值。</Paragraph>
        <Table<OdocNumberAbbr>
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={abbrItems}
          columns={[
            { title: '业务键', dataIndex: 'bizKey' },
            { title: '简称', dataIndex: 'name', render: (v: string) => v || '-' },
            { title: '编码', dataIndex: 'code', render: (v: string) => v || '-' },
            {
              title: '操作', width: 70,
              render: (_, r) => <Button type="link" danger size="small" onClick={() => removeAbbr(r.id)}>删除</Button>,
            },
          ]}
        />
        <div style={{ marginTop: 12 }}>
          <Space wrap>
            <Input
              style={{ width: 200 }}
              placeholder="业务键（默认取字段名）"
              value={abbrBizKey}
              onChange={(e) => setAbbrBizKey(e.target.value)}
            />
            <Input style={{ width: 180 }} placeholder="简称" value={abbrName} onChange={(e) => setAbbrName(e.target.value)} />
            <Input style={{ width: 180 }} placeholder="编码（可选）" value={abbrCode} onChange={(e) => setAbbrCode(e.target.value)} />
          </Space>
          <div style={{ marginTop: 6, color: '#999' }}>
            选择框组成项可把业务键填成<b>选项值</b>（如 2），机构组成项可填<b>机构ID</b>；留空则按字段名匹配。
          </div>
        </div>
      </Modal>
    </Spin>
  );
};

export default ProcessNumberSettings;
