import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Input, Select, Switch, Button, Space, Tooltip, Typography, Empty, Segmented, Tag, message } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, HolderOutlined, PlusOutlined } from '@ant-design/icons';
import FieldMultiSelectModal from '@/components/FormMode/FieldMultiSelectModal';
import {
  FORMULA_FUNCTION_GROUPS,
  FORMULA_TRIGGER_OPTIONS,
  getFormulaDestFields,
  getFormulaDestRefs,
  getFormulaFieldTokenRanges,
  getFormulaTriggerRefs,
  isFormulaFieldTokenEditSafe,
  makeFormulaFieldRef,
  normalizeFormulaFieldScope,
  parseFormulaFieldRef,
  validateFormulaExpression,
  type FormulaConfig,
  type FormulaFunctionDef,
  type CustomFormula,
} from '../utils/formulaUtils';

const { Text } = Typography;

/** 公式弹框「数据」面板的字段项：scope 用于按主表/明细表/标签页分组（按WeaTransferList） */
export interface FormulaDataField {
  label: string;
  value: string;
  scope: string;
}

export interface FormulaDialogPayload {
  /** 主公式表达式（= 列表第 1 条） */
  expr: string;
  /** 主公式配置（= 列表第 1 条，不含 expr） */
  cfg: FormulaConfig;
  /** 全量公式列表（一格多公式，index 0 = 主公式，其 expr 即 cell.f） */
  list?: FormulaConfig[];
}

interface FormulaDialogProps {
  open: boolean;
  /** 「选择单元格」期间临时隐藏（不卸载，保留已编辑内容） */
  hidden?: boolean;
  /** 初始值（编辑已有公式格时回显） */
  initial?: { expr: string; cfg: FormulaConfig; list?: FormulaConfig[] } | null;
  /** 目标字段下拉（表单字段定义） */
  fieldOptions: { label: string; value: string; scope?: string }[];
  /** 数据面板字段（按 scope 分组） */
  dataFields?: FormulaDataField[];
  onCancel: () => void;
  onSave: (payload: FormulaDialogPayload) => void;
  onClear: () => void;
  /** 选择单元格：收起弹框让玩家点画布，结果通过 onCellPicked 回填 */
  onPickCell?: () => void;
  /** 画布点选完成后回填的引用文本（由父组件置入，回填后置空） */
  pickedRef?: string | null;
  /** 已定义的自定义函数（从后端 workflow_formula 加载），合并进函数面板 */
  customFunctions?: CustomFormula[];
  /** 打开「自定义函数管理」弹框 */
  onManageCustomFunctions?: () => void;
}

/** 既有规范 计算符：+ - > ≥ = × ÷ < ≤ ≠ ( ) % 空格 + 退格 */
const OPERATORS = ['+', '-', '*', '/', '>', '>=', '=', '<', '<=', '<>', '(', ')', ',', ' '];

/** 多选字段按钮：长字段列表省略显示，完整文本走 title */
const PICKER_BUTTON_STYLE: React.CSSProperties = { textAlign: 'left', height: 30, overflow: 'hidden' };
const PICKER_TEXT_STYLE: React.CSSProperties = {
  display: 'block', width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};

const HELP = [
  '表达式以 = 开头，例如：=SUM(A1:A10)',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: 公式里的字段引用语法（${字段名}）不是模板字符串
  '字段用 ${字段名} 引用，例如：=${借款金额}*0.05',
  '字段引用为整体占位符，不能逐字修改；选中后按退格可整体移除',
  '运算符：+ - * / > >= = < <= <> ( ) ,',
  '支持多行；每行一条赋值表达式',
].join('\n');

/** 把一条公式配置拆成「表达式 + 其余配置」（expr 单独维护，避免与配置项混淆） */
const splitFormulaCfg = (item: any): { expr: string; cfg: FormulaConfig } => {
  const { expr, ...rest } = (item || {}) as any;
  return { expr: String(expr || ''), cfg: rest as FormulaConfig };
};

/**
 * 既有规范 风格「插入公式」弹框（轻量版）。
 *
 * 按 `FormularDialog.js`(830×690 WeaDialog) 的布局：
 *  - 顶部：公式名称 / 目标字段 / 触发动作 / 金额大写
 *  - 中部：多行表达式编辑区 + 14 个计算符按钮 + 语法帮助 + 选择单元格
 *  - 底部左「数据」面板（按主表/明细表/标签页分组 + 搜索 + 双击插入字段引用）
 *  - 底部右「函数」面板（分类 + 搜索 + 说明 + 双击插入函数）
 *  - 保存前校验（非空 / = 开头 / 括号匹配），底部保存 / 清除 / 取消
 *
 * 表达式口径：Univer 原生 =SUM(A1:A10) 为主，另支持 ${字段名} 字段引用。
 */
const FormulaDialog: React.FC<FormulaDialogProps> = ({
  open,
  hidden = false,
  initial,
  fieldOptions,
  dataFields = [],
  onCancel,
  onSave,
  onClear,
  onPickCell,
  pickedRef,
  customFunctions = [],
  onManageCustomFunctions,
}) => {
  // 目标字段下拉防御性去重（父组件已按 fieldName 去重，这里再兜底一次）
  const targetFieldOptions = useMemo(() => {
    const seen = new Set<string>();
    return fieldOptions.filter((o) => {
      const value = String(o?.value || '');
      // 同名但作用域不同的字段（主表/明细表）要保留，按完整 label 去重
      const key = `${String(o?.label || '')}::${value}`;
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [fieldOptions]);
  // 按「作用域::字段名」找选项；旧值只有字段名时退化为按名字找
  const optionByRef = (value?: string): { label: string; value: string; scope?: string } | null => {
    const raw = String(value || '').trim();
    if (!raw) return null;
    const { scope, name } = parseFormulaFieldRef(raw);
    const all = [...fieldOptions, ...dataFields] as Array<{ label: string; value: string; scope?: string }>;
    if (scope) {
      const scoped = all.find((o) => String(o.value) === name
        && normalizeFormulaFieldScope(o.scope) === scope);
      if (scoped) return scoped;
    }
    return all.find((o) => String(o.value) === (name || raw)) || null;
  };
  // 公式内容里的字段引用：带作用域，避免主表/明细表同名字段混淆
  const fieldRefOf = (f: { label: string; value: string; scope?: string }): string =>
    makeFormulaFieldRef(f.scope, f.value);

  // 「字段名=公式」展示：取目标字段（无目标时退到公式所在字段）的中文标签
  const fieldLabelOf = (value?: string): string => {
    const raw = String(value || '').trim();
    if (!raw) return '字段';
    const { name } = parseFormulaFieldRef(raw);
    const hit = optionByRef(raw);
    const rawLabel = String(hit?.label || name || raw);
    return rawLabel.replace(/^\[[^\]]+\]\s*/, '').replace(/（[^）]*）$/, '').trim() || name || raw;
  };
  // 已选字段展示：保留 [主表]/[明细表N] 前缀，便于区分作用域
  const fieldFullLabelOf = (value?: string): string => {
    const raw = String(value || '').trim();
    if (!raw) return '字段';
    const { name } = parseFormulaFieldRef(raw);
    const hit = optionByRef(raw);
    return String(hit?.label || name || raw);
  };
  const destLabelText = (item: FormulaConfig): string => {
    const refs = getFormulaDestRefs(item);
    return (refs.length ? refs : [String(item.sourceField || '')]).map(fieldLabelOf).join('、');
  };
  // 公式内容左侧前缀：按作用域引用展示全部目标字段（多选时以、分隔），不再只取 destField
  const contentDestLabelText = (item: FormulaConfig): string => {
    const refs = getFormulaDestRefs(item);
    return (refs.length ? refs : [String(item.sourceField || '')]).map(fieldLabelOf).join('、') || '字段';
  };
  const formulaDisplayText = (item: FormulaConfig): string => {
    const raw = String(item.expr || '').trim();
    // 表达式本身已以 = 开头，前缀不再补 =，避免出现 字段==SUM(...)
    return `${destLabelText(item)}${raw.startsWith('=') ? raw : `=${raw || '='}`}`;
  };

  const [destPickerOpen, setDestPickerOpen] = useState(false);
  const [triggerPickerOpen, setTriggerPickerOpen] = useState(false);
  const [expr, setExpr] = useState('');
  const [cfg, setCfg] = useState<FormulaConfig>({});
  // 公式列表（一格多公式，按workflow_formula_htmllayout）：index 0 = 主公式
  const [list, setList] = useState<FormulaConfig[]>([]);
  // 当前正在编辑的公式在列表中的下标
  const [activeIdx, setActiveIdx] = useState(0);
  // 公式列表拖拽排序：拖拽源下标 / 当前悬停目标下标
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const [fieldScope, setFieldScope] = useState<string>('全部');
  const [fieldSearch, setFieldSearch] = useState('');
  const [funGroup, setFunGroup] = useState<string>('all');
  const [funSearch, setFunSearch] = useState('');
  const textRef = useRef<any>(null);
  // 只在「关闭 → 打开」的上升沿回显初始值：父组件每次渲染都会新建 initial 对象，
  // 若把它放进依赖数组，用户编辑过程中任何父级重渲染都会把表达式/配置重置掉。
  const wasOpenRef = useRef(false);
  // 画布点选回填去重标记：声明必须早于引用它的 effect，避免 TDZ
  const lastPickedRef = useRef<string | null>(null);
  // 占位符保护提示节流，避免连续输入时反复弹 message
  const lastWarnRef = useRef(0);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      // 公式列表：优先用初始列表（旧数据无列表时按单条公式构造）
      const raw = Array.isArray(initial?.list) ? initial?.list : [];
      const base: FormulaConfig[] = raw.length
        ? raw.map((c) => ({ ...c }))
        : [{ ...(initial?.cfg || {}), expr: initial?.expr || '=' }];
      setList(base);
      setActiveIdx(0);
      const first = splitFormulaCfg(base[0] || {});
      setExpr(first.expr || initial?.expr || '=');
      setCfg(first.cfg);
      setFieldScope('全部');
      setFieldSearch('');
      setFunGroup('all');
      setFunSearch('');
      // 新一轮打开重置去重标记，否则再次点选同一个单元格引用会被误判为重复
      lastPickedRef.current = null;
    }
    wasOpenRef.current = open;
  }, [open]);

  // 画布点选回填：把引用插到光标处。用 ref 去重，避免父组件重渲染时重复插入同一引用。
  useEffect(() => {
    if (!open || !pickedRef || pickedRef === lastPickedRef.current) return;
    lastPickedRef.current = pickedRef;
    insertAtCursor(pickedRef);
  }, [pickedRef, open]);

  const warnProtectedToken = () => {
    const now = Date.now();
    if (now - lastWarnRef.current < 1500) return;
    lastWarnRef.current = now;
    message.warning('字段引用为整体占位符，不能逐字修改；选中后按退格/删除可整体移除');
  };

  /** 光标/选区落在占位符内部时整体移到占位符末尾，避免按钮插入把占位符拆坏 */
  const clampToTokenBoundary = (start: number, end: number): [number, number] => {
    const hit = getFormulaFieldTokenRanges(expr).find((r) => start < r.end && end > r.start);
    return hit ? [hit.end, hit.end] : [start, end];
  };

  /** 输入框 onChange：普通文本随意改，已有字段占位符必须原样保留（只允许新增） */
  const onExprChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    if (!isFormulaFieldTokenEditSafe(expr, next)) {
      e.target.value = expr; // 受控组件：同步恢复 DOM，避免界面与 state 不一致
      warnProtectedToken();
      return;
    }
    setExpr(next);
  };

  /**
   * 退格/删除：占位符只能整体移除，不能从中间逐字删。
   * 选区完整命中占位符、或光标位于占位符内侧（含紧贴内侧）时整体删除；部分覆盖则拦截。
   */
  const deleteGuarded = (
    key: 'Backspace' | 'Delete',
    start: number,
    end: number,
    ta?: HTMLTextAreaElement,
  ) => {
    const ranges = getFormulaFieldTokenRanges(expr);
    const caret = start;
    const whole = ranges.find((r) => r.start === start && r.end === end);
    // 光标贴内侧/位于内部时整体移除；多格选区不在此分支处理
    const token = start === end ? ranges.find((r) => key === 'Backspace'
      ? caret > r.start && caret <= r.end
      : caret >= r.start && caret < r.end) : undefined;
    const target = whole || token;
    if (target) {
      setExpr(expr.slice(0, target.start) + expr.slice(target.end));
      requestAnimationFrame(() => {
        try { ta?.focus(); ta?.setSelectionRange(target.start, target.start); } catch { /* ignore */ }
      });
      return;
    }
    // 选区部分覆盖占位符（例如从占位符中间拖选）→ 拒绝
    if (ranges.some((r) => start < r.end && end > r.start)) {
      warnProtectedToken();
      return;
    }
    const next = start !== end
      ? expr.slice(0, start) + expr.slice(end)
      : key === 'Backspace'
        ? (start > 0 ? expr.slice(0, start - 1) + expr.slice(start) : expr)
        : (start < expr.length ? expr.slice(0, start) + expr.slice(start + 1) : expr);
    if (next === expr) return;
    setExpr(next);
    const pos = start !== end ? start : key === 'Backspace' ? Math.max(0, start - 1) : start;
    requestAnimationFrame(() => {
      try { ta?.focus(); ta?.setSelectionRange(pos, pos); } catch { /* ignore */ }
    });
  };

  const onExprKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return;
    const ta = e.currentTarget;
    e.preventDefault(); // 删除统一由 deleteGuarded 处理，避免浏览器先改坏占位符
    deleteGuarded(e.key, ta.selectionStart ?? 0, ta.selectionEnd ?? ta.selectionStart ?? 0, ta);
  };

  /** caretBack：插入后光标从文本末尾回退几位（函数插入回退 1，定位到括号内） */
  const insertAtCursor = (text: string, caretBack = 0) => {
    const ta = textRef.current?.resizableTextArea?.textArea || textRef.current?.textarea;
    if (!ta) {
      setExpr((prev) => prev + text);
      return;
    }
    const [start, end] = clampToTokenBoundary(
      ta.selectionStart ?? expr.length,
      ta.selectionEnd ?? expr.length,
    );
    const next = expr.slice(0, start) + text + expr.slice(end);
    if (!isFormulaFieldTokenEditSafe(expr, next)) {
      warnProtectedToken();
      return;
    }
    setExpr(next);
    requestAnimationFrame(() => {
      try {
        ta.focus();
        const pos = start + text.length - caretBack;
        ta.setSelectionRange(pos, pos);
      } catch { /* 光标恢复失败不影响内容 */ }
    });
  };

  const backspace = () => {
    const ta = textRef.current?.resizableTextArea?.textArea || textRef.current?.textarea;
    deleteGuarded('Backspace', ta?.selectionStart ?? expr.length, ta?.selectionEnd ?? expr.length, ta);
  };

  const patchCfg = (patch: Partial<FormulaConfig>) => setCfg((prev) => ({ ...prev, ...patch }));

  // ── 公式列表操作（一格多公式）────────────────────────────────────────────
  /** 把编辑缓冲写回列表当前项 */
  const commitActive = () => {
    setList((prev) => {
      if (!prev.length) return prev;
      const next = [...prev];
      next[activeIdx] = { ...(next[activeIdx] || {}), ...cfg, expr };
      return next;
    });
  };

  /** 切换正在编辑的公式 */
  const selectFormula = (idx: number) => {
    if (idx === activeIdx) return;
    commitActive();
    const target = splitFormulaCfg(list[idx] || {});
    setActiveIdx(idx);
    setExpr(target.expr || '=');
    setCfg(target.cfg);
  };

  /** 新增一条公式 */
  const addFormula = () => {
    commitActive();
    const nextIdx = list.length;
    setList((prev) => [...prev, { expr: '=', name: '' }]);
    setActiveIdx(nextIdx);
    setExpr('=');
    setCfg({});
  };

  /** 删除一条公式 */
  const removeFormula = (idx: number) => {
    const nextLen = Math.max(list.length - 1, 0);
    setList((prev) => prev.filter((_, i) => i !== idx));
    if (idx < activeIdx) {
      setActiveIdx((p) => Math.max(p - 1, 0));
    } else if (idx === activeIdx) {
      const ni = Math.min(activeIdx, Math.max(nextLen - 1, 0));
      setActiveIdx(ni);
      if (nextLen === 0) {
        // 删空：清空编辑缓冲（列表已空，保存时会提示「至少添加一条公式」）
        setExpr('=');
        setCfg({});
        return;
      }
      const target = splitFormulaCfg(list[ni] || list[idx] || {});
      setExpr(target.expr || '=');
      setCfg(target.cfg);
    }
  };

  /**
   * 把公式从 from 位置拖到 to 位置（第 1 条始终是主公式）。
   * 先把编辑缓冲写回列表再重排，避免拖动时丢失未提交的输入。
   */
  const reorderFormula = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return;
    const next = list.map((c, i) => (i === activeIdx ? { ...c, ...cfg, expr } : { ...c }));
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setList(next);
    // 正在编辑的那条跟着移动；区间内的其它条相应顺延/前移
    setActiveIdx((prev) => {
      if (prev === from) return to;
      if (from < prev && prev <= to) return prev - 1;
      if (to <= prev && prev < from) return prev + 1;
      return prev;
    });
  };

  /** 上移 / 下移一条公式（改变主公式顺序） */
  const moveFormula = (idx: number, dir: -1 | 1) => reorderFormula(idx, idx + dir);

  const scopes = useMemo(() => {
    const set = new Set(dataFields.map((f) => f.scope));
    return ['全部', ...Array.from(set)];
  }, [dataFields]);

  const filteredFields = useMemo(() => {
    const kw = fieldSearch.trim().toLowerCase();
    return dataFields.filter(
      (f) =>
        (fieldScope === '全部' || f.scope === fieldScope) &&
        (!kw || f.label.toLowerCase().includes(kw) || f.value.toLowerCase().includes(kw)),
    );
  }, [dataFields, fieldScope, fieldSearch]);

  const allFunctionGroups = useMemo(() => {
    const base = FORMULA_FUNCTION_GROUPS.map((g) => ({ ...g, items: g.items }));
    const customItems = (customFunctions || []).map<FormulaFunctionDef>((f) => ({
      name: f.name,
      group: 'custom',
      desc: f.formulaDesc || f.fnCode || '',
    }));
    if (customItems.length) {
      base.push({ group: 'custom', label: '自定义函数', items: customItems });
    }
    return base;
  }, [customFunctions]);


  const filteredFunctions = useMemo(() => {
    const kw = funSearch.trim().toLowerCase();
    const groups = funGroup === 'all'
      ? allFunctionGroups
      : allFunctionGroups.filter((g) => g.group === funGroup);
    return groups.flatMap((g) => g.items).filter(
      (f) => !kw || f.name.toLowerCase().includes(kw) || f.desc.toLowerCase().includes(kw),
    );
  }, [funGroup, funSearch, allFunctionGroups]);

  const doSave = () => {
    // 提交前把编辑缓冲写回列表当前项
    const finalList = list.map((c, i) => (i === activeIdx ? { ...c, ...cfg, expr } : { ...c }));
    if (!finalList.length) {
      message.warning('请至少添加一条公式');
      return;
    }
    // 逐条校验（空 / = 开头 / 括号匹配）
    for (let i = 0; i < finalList.length; i++) {
      const err = validateFormulaExpression(finalList[i]?.expr || '');
      if (err) {
        message.warning(`第 ${i + 1} 条公式：${err}`);
        return;
      }
      if (!getFormulaDestFields(finalList[i]).length) {
        message.warning(`第 ${i + 1} 条公式：请选择目标字段（结果写入）`);
        return;
      }
    }
    const main = splitFormulaCfg(finalList[0]);
    onSave({ expr: main.expr.trim(), cfg: main.cfg, list: finalList });
  };

  const destRefs = getFormulaDestRefs(cfg);
  const triggerRefs = getFormulaTriggerRefs(cfg);
  const destPickerText = destRefs.length
    ? destRefs.map(fieldFullLabelOf).join('、')
    : '选择公式结果要写入的字段';
  const triggerPickerText = triggerRefs.length
    ? triggerRefs.map(fieldFullLabelOf).join('、')
    : '未选择（不触发）';

  return (
    <>
    <Modal
      title="插入公式"
      open={open}
      onCancel={onCancel}
      width="min(1100px, 96vw)"
      // 选择单元格期间：只隐藏弹框本体并去掉遮罩，让画布可点击；组件不卸载以保留编辑内容
      rootClassName={hidden ? 'formula-dialog-picking' : undefined}
      mask={!hidden}
      style={hidden ? { visibility: 'hidden' } : undefined}
      // 与承载设计器的 Modal 一致：关闭 focus trap，避免嵌套弹层焦点互抢
      focusable={{ trap: false }}
      footer={
        <Space>
          <Button danger onClick={onClear}>清除</Button>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={doSave}>保存</Button>
        </Space>
      }
    >
      <div
        style={{
          display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0,
          maxHeight: 'calc(100vh - 170px)', overflowY: 'auto', paddingRight: 2,
        }}
      >

        {/* ── 公式列表（一格多公式，按workflow_formula_htmllayout） ── */}
        <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text strong style={{ fontSize: 12 }}>
              公式列表（可拖动排序，一个单元格可配置多条公式，第 1 条为主公式）
            </Text>
            <Button size="small" type="link" icon={<PlusOutlined />} onClick={addFormula}>
              新增公式
            </Button>
          </div>
          <div style={{ maxHeight: 150, overflow: 'auto', marginTop: 6 }}>
            {list.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无公式，点击「新增公式」添加" />
            ) : (
              list.map((c, i) => {
                const active = i === activeIdx;
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: 公式列表按下标标识，顺序即语义
                    key={i}
                    draggable
                    onClick={() => selectFormula(i)}
                    onDragStart={(e) => {
                      setDragIdx(i);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(i));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropIdx !== i) setDropIdx(i);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const raw = e.dataTransfer.getData('text/plain');
                      const from = dragIdx ?? (raw ? Number(raw) : NaN);
                      if (Number.isInteger(from)) reorderFormula(from, i);
                      setDragIdx(null);
                      setDropIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setDropIdx(null);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 6px',
                      cursor: 'grab',
                      fontSize: 12,
                      borderRadius: 4,
                      opacity: dragIdx === i ? 0.5 : 1,
                      boxShadow: dropIdx === i && dragIdx !== i ? 'inset 0 2px 0 #1677ff' : undefined,
                      background: active ? '#e6f4ff' : 'transparent',
                    }}
                  >
                    <Tooltip title="按住拖动排序">
                      <HolderOutlined style={{ flexShrink: 0, color: '#999', cursor: 'grab' }} />
                    </Tooltip>
                    <Tag color={active ? 'blue' : 'default'}>{i === 0 ? '主' : i + 1}</Tag>
                    <Text
                      style={{
                        width: 110,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {c.name || '（未命名）'}
                    </Text>
                    <Text
                      code
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {formulaDisplayText(c)}
                    </Text>
                    {getFormulaDestFields(c).map((name) => (
                      <Tag key={name} style={{ flexShrink: 0 }}>{name}</Tag>
                    ))}
                    <Button
                      size="small"
                      type="text"
                      style={{ flexShrink: 0 }}
                      icon={<ArrowUpOutlined />}
                      disabled={i === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveFormula(i, -1);
                      }}
                    />
                    <Button
                      size="small"
                      type="text"
                      style={{ flexShrink: 0 }}
                      icon={<ArrowDownOutlined />}
                      disabled={i === list.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        moveFormula(i, 1);
                      }}
                    />
                    <Button
                      size="small"
                      type="text"
                      danger
                      style={{ flexShrink: 0 }}
                      icon={<DeleteOutlined />}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFormula(i);
                      }}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ── 顶部：公式名称 / 目标字段 / 触发动作 / 金额大写 ── */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, minWidth: 0 }}>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>公式名称</Text>
            <Input
              size="small"
              placeholder="例如：合计金额"
              value={cfg.name || ''}
              onChange={(e) => patchCfg({ name: e.target.value })}
            />
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>目标字段（结果写入，可多选）</Text>
            <Button
              size="small"
              block
              title={destPickerText}
              style={PICKER_BUTTON_STYLE}
              onClick={() => setDestPickerOpen(true)}
            >
              <span style={PICKER_TEXT_STYLE}>{destPickerText}</span>
            </Button>
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>触发动作</Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              placeholder="值改变 / 载入时"
              value={cfg.trigger}
              options={FORMULA_TRIGGER_OPTIONS}
              onChange={(v) => patchCfg({ trigger: v })}
            />
          </div>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              触发字段（值改变时，可多选；不选则任意字段变化不触发）
            </Text>
            <Button
              size="small"
              block
              title={triggerPickerText}
              style={PICKER_BUTTON_STYLE}
              onClick={() => setTriggerPickerOpen(true)}
            >
              <span style={PICKER_TEXT_STYLE}>{triggerPickerText}</span>
            </Button>
          </div>
          <div
            style={{
              gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 10,
              paddingTop: 14, minWidth: 0, flexWrap: 'nowrap',
            }}
          >
            <Text type="secondary" style={{ fontSize: 12, flex: 'none', whiteSpace: 'nowrap' }}>金额大写</Text>
            <Switch size="small" style={{ flex: 'none' }} checked={!!cfg.chinese} onChange={(v) => patchCfg({ chinese: v })} />
            <Text type="secondary" style={{ fontSize: 12, flex: 'none', whiteSpace: 'nowrap' }}>公式描述</Text>
            <Input
              size="small"
              placeholder="可选"
              style={{ flex: 1, minWidth: 0 }}
              value={cfg.desc || ''}
              onChange={(e) => patchCfg({ desc: e.target.value })}
            />
          </div>
        </div>

        {/* ── 中部：表达式 + 计算符 ── */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text strong style={{ fontSize: 12 }}>
              公式内容
              {list.length > 0 ? `（第 ${activeIdx + 1} 条 / 共 ${list.length} 条）` : ''}
            </Text>
            <Space size={4}>
              {onPickCell && <Button size="small" onClick={onPickCell}>选择单元格</Button>}
              <Tooltip title={<pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{HELP}</pre>}>
                <Button size="small" type="link">语法说明</Button>
              </Tooltip>
            </Space>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
            <Text
              code
              title={contentDestLabelText(cfg)}
              style={{
                flex: 'none', maxWidth: 220, paddingTop: 5, fontSize: 13,
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}
            >
              {contentDestLabelText(cfg)}
            </Text>
            <Input.TextArea
              ref={textRef}
              rows={4}
              value={expr}
              onChange={onExprChange}
              onKeyDown={onExprKeyDown}
              // biome-ignore lint/suspicious/noTemplateCurlyInString: 公式里的字段引用语法（${字段名}）不是模板字符串
              placeholder={'=SUM(A1:A10)\n=${借款金额}*0.05'}
              style={{ flex: 1, minWidth: 0, fontFamily: 'Consolas, Monaco, monospace', fontSize: 13 }}
            />
          </div>
          <Text type="secondary" style={{ display: 'block', fontSize: 11, marginTop: 4 }}>
            字段引用为整体占位符，不能逐字修改；双击下方字段插入，选中占位符后按退格可整体移除。
          </Text>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {OPERATORS.map((op) => (
              <Button key={op} size="small" style={{ minWidth: 30 }} onClick={() => insertAtCursor(op)}>
                {op === ' ' ? '␣' : op}
              </Button>
            ))}
            <Button size="small" onClick={backspace}>← 退格</Button>
          </div>
        </div>

        {/* ── 底部：数据面板 / 函数面板 ── */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, minWidth: 0 }}>
          <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: 8 }}>
            <Text strong style={{ fontSize: 12 }}>数据</Text>
            <div style={{ display: 'flex', gap: 6, margin: '6px 0' }}>
              <Segmented
                size="small"
                value={fieldScope}
                onChange={(v) => setFieldScope(String(v))}
                options={scopes}
                style={{ maxWidth: '100%', overflowX: 'auto' }}
              />
            </div>
            <Input.Search
              size="small"
              allowClear
              placeholder="搜索字段"
              value={fieldSearch}
              onChange={(e) => setFieldSearch(e.target.value)}
            />
            <div style={{ maxHeight: 170, overflow: 'auto', marginTop: 6 }}>
              {filteredFields.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配字段" />
              ) : filteredFields.map((f) => (
                <Tooltip key={`${f.scope}_${f.value}`} title={`双击插入 \${${fieldRefOf(f)}}`}>
                  <div
                    onDoubleClick={() => insertAtCursor(`\${${fieldRefOf(f)}}`)}
                    style={{
                      padding: '3px 6px', cursor: 'pointer', fontSize: 12,
                      borderRadius: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}
                    className="formula-field-row"
                  >
                    <Text type="secondary" style={{ fontSize: 11 }}>[{f.scope}] </Text>{f.label}
                  </div>
                </Tooltip>
              ))}
            </div>
          </div>

          <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text strong style={{ fontSize: 12 }}>函数</Text>
              <Button type="link" size="small" onClick={onManageCustomFunctions}>
                管理自定义函数
              </Button>
            </div>
            <div style={{ display: 'flex', gap: 6, margin: '6px 0' }}>
              <Select
                size="small"
                style={{ flex: 1 }}
                value={funGroup}
                onChange={setFunGroup}
                options={[
                  { label: '全部函数', value: 'all' },
                  ...allFunctionGroups.map((g) => ({ label: g.label, value: g.group })),
                ]}
              />
              <Input.Search
                size="small"
                allowClear
                style={{ flex: 1 }}
                placeholder="搜索函数"
                value={funSearch}
                onChange={(e) => setFunSearch(e.target.value)}
              />
            </div>
            <div style={{ maxHeight: 170, overflow: 'auto', marginTop: 6 }}>
              {filteredFunctions.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配函数" />
              ) : filteredFunctions.map((f) => (
                <Tooltip key={f.name} title={<span>{f.desc}<br />双击插入函数，光标停在括号内</span>}>
                  <div
                    onDoubleClick={() => insertAtCursor(`${f.name}()`, 1)}
                    style={{
                      padding: '3px 6px', cursor: 'pointer', fontSize: 12,
                      borderRadius: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}
                    className="formula-field-row"
                  >
                    <Text code>{f.name}</Text>
                    <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>{f.desc}</Text>
                  </div>
                </Tooltip>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Modal>
    <FieldMultiSelectModal
      open={destPickerOpen}
      title="选择目标字段（可多选）"
      options={targetFieldOptions}
      value={getFormulaDestRefs(cfg)}
      valueMode="ref"
      showScopePrefix={false}
      onCancel={() => setDestPickerOpen(false)}
      onOk={(refs) => {
        const names = refs.map((r) => parseFormulaFieldRef(r).name).filter(Boolean);
        patchCfg({
          destFieldRefs: refs,
          destField: names[0] || undefined,
          destFields: names,
        });
        setDestPickerOpen(false);
      }}
    />
    <FieldMultiSelectModal
      open={triggerPickerOpen}
      title="选择触发字段（可多选）"
      options={targetFieldOptions}
      value={getFormulaTriggerRefs(cfg)}
      valueMode="ref"
      showScopePrefix={false}
      onCancel={() => setTriggerPickerOpen(false)}
      onOk={(refs) => {
        patchCfg({
          triggerFieldRefs: refs,
          triggerFields: refs.map((r) => parseFormulaFieldRef(r).name).filter(Boolean),
        });
        setTriggerPickerOpen(false);
      }}
    />
    </>
  );
};

export default FormulaDialog;
