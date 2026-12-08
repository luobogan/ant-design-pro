import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Card, App, Button, Spin } from 'antd';
import { useDrop } from 'react-dnd';
import { Univer, LocaleType, UniverInstanceType, mergeLocales, IUndoRedoService, ICommandService, LocaleService } from '@univerjs/core';
import { UniverRenderEnginePlugin } from '@univerjs/engine-render';
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula';
import { UniverUIPlugin, IMenuManagerService, ComponentManager, IRibbonService } from '@univerjs/ui';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import { UniverSheetsUIPlugin, ISheetClipboardService } from '@univerjs/sheets-ui';
import { UniverDocsPlugin } from '@univerjs/docs';
import { UniverDocsUIPlugin } from '@univerjs/docs-ui';
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula';
import { UniverSheetsFormulaUIPlugin } from '@univerjs/sheets-formula-ui';
import { UniverSheetsNumfmtPlugin } from '@univerjs/sheets-numfmt';
import { UniverSheetsNumfmtUIPlugin } from '@univerjs/sheets-numfmt-ui';
import { UniverSheetsDataValidationPlugin } from '@univerjs/sheets-data-validation';

// 关键：导入 sheets facade 侧效应，为 FUniver 添加 createWorkbook 等方法
// 必须在导入 FUniver 之前执行
import '@univerjs/sheets/facade';

// 导入 FUniver 类（Facade API 的入口）
// FUniver 需要通过 FUniver.newAPI(univer) 来创建实例，不能直接 new FUniver()
import { FUniver } from '@univerjs/core/facade';

// 关键：导入 ui facade 侧效应，为 FUniver 扩展 createMenu / createSubmenu。
// 缺少它时 window.__univerFAPI 上没有 createMenu，设计器的自定义 ribbon 页签无法注册。
import '@univerjs/ui/facade';

// 关键：导入 sheets-ui facade 侧效应，为 FWorksheet 添加 hitTest 等方法
// 这行代码会执行 FWorksheet.extend(FWorksheetUIMixin)，将 hitTest 方法添加到 FWorksheet 原型上
import '@univerjs/sheets-ui/facade';

// 关键：导入 sheets-formula facade 侧效应，为 FUniver 添加 registerFunction。
// 缺少它时 FUniver 上没有 registerFunction，自定义函数无法注册到 Univer 引擎，
// 设计态画布里的自定义函数单元格会显示 #NAME?。
import '@univerjs/sheets-formula/facade';

import { registerDesignerRibbon } from '../ribbonRegistry';
// 自定义函数（workflow_formula）→ Univer 引擎：让设计态画布也能计算自定义函数
import { registerCustomFunctionsToUniver } from '../utils/univerCustomFunction';
import {
  getFormulaConfigs,
  getFormulaDestFields,
  getFormulaDestRefs,
  getFormulaTriggerRefs,
  parseFormulaFieldRef,
  shiftFormulaRefs,
  type CustomFormula,
  type FormulaConfig,
} from '../utils/formulaUtils';
import { EXCEL_PREVIEW_TOKENS } from '@/components/FormMode/fieldTokens';

// 多实例「当前激活 Univer 实例」栈：主画布 + 标签页/明细表子画布可能同时存活。
// 保证 window.__univerFAPI / univerExcelGrid / __univerMenuManager 等桥接全局
// 始终指向「最后初始化且未卸载」的实例，避免子画布关闭后主画布命令（格式/字段属性等）失效。
const __univerActiveStack: any[] = [];
/** 公式目标字段归一化：兼容界面里出现 loanamt() 这类带括号写法 */
const normalizeFormulaFieldName = (v: any): string => String(v || '').trim().replace(/\(\)\s*$/, '');
/** 公式配置涉及的字段：目标字段 + 触发字段 + 公式所在字段（均显示（fx）） */
const formulaFieldNames = (c: any): string[] => Array.from(new Set([
  ...getFormulaDestFields(c),
  ...getFormulaDestRefs(c).map((r) => parseFormulaFieldRef(r).name),
  ...getFormulaTriggerRefs(c).map((r) => parseFormulaFieldRef(r).name),
  String((c as any)?.sourceField || ''),
])).filter(Boolean).map(normalizeFormulaFieldName);
/** 同步 destField / destFields：destField 始终等于多目标首项，兼容旧读取方 */
const normalizeFormulaConfigDests = (cfg: any, defaultField?: string): any => {
  const fields = getFormulaDestFields(cfg);
  // 旧版 destFieldRefs 可能存的是纯字段名，按主表迁移，避免与明细表同名字段混淆
  const refs = getFormulaDestRefs(cfg).map((r) => (
    String(r).includes('::') ? String(r) : `main::${parseFormulaFieldRef(r).name}`
  ));
  if (!fields.length && refs.length) fields.push(parseFormulaFieldRef(refs[0]).name);
  if (!fields.length && defaultField) fields.push(defaultField);
  const finalRefs = refs.length ? Array.from(new Set(refs)) : fields.map((f) => `main::${f}`);
  return { ...cfg, destField: fields[0] || undefined, destFields: fields, destFieldRefs: finalRefs };
};
/** 供模块级 getCellDisplayValue 读取当前激活画布的公式配置（formulaCfgMapRef 在组件内） */
const getActiveFormulaCfgMap = (): Record<string, FormulaConfig[]> | null => {
  const top = __univerActiveStack[__univerActiveStack.length - 1];
  return top?.formulaCfgMapRef?.current || null;
};
const __applyTopToWindow = () => {
  const top = __univerActiveStack[__univerActiveStack.length - 1];
  const assign = (k: string, v: any) => {
    if (v == null) delete (window as any)[k];
    else (window as any)[k] = v;
  };
  if (top) {
    assign('__univerFAPI', top.fUniver);
    assign('univerExcelGrid', top.gridApi);
    assign('__univerMenuManager', top.mm);
    assign('__univerCommandService', top.cmd);
    assign('__univerComponentManager', top.cm);
    assign('__univerRibbonService', top.ribbon);
    assign('__univerLocaleService', top.locale);
    assign('__univerClipboardService', top.clipboard);
  } else {
    [
      '__univerFAPI', 'univerExcelGrid', '__univerMenuManager', '__univerCommandService',
      '__univerComponentManager', '__univerRibbonService', '__univerLocaleService', '__univerClipboardService',
    ].forEach((k) => delete (window as any)[k]);
  }
};

// 手动确保 FWorksheet 原型上有 hitTest 方法
// 解决模块实例不一致的问题
// 注意：FWorksheetUIMixin 是内部类，不能直接导入
// 正确的方法是导入 @univerjs/sheets-ui/facade 模块（副作用导入），它会自动执行 FWorksheet.extend(FWorksheetUIMixin)
import { FWorksheet } from '@univerjs/sheets/facade';
import '@univerjs/sheets-ui/facade';

// 在运行时手动调用 extend（如果上面的副作用导入没有生效）
try {
  // 动态导入以触发副作用
  require('@univerjs/sheets-ui/facade');
} catch (e) {
  console.warn('[Init] 无法导入 @univerjs/sheets-ui/facade:', e);
}

// 导入语言包
import DesignZhCN from '@univerjs/design/locale/zh-CN';
import UIZhCN from '@univerjs/ui/locale/zh-CN';
import DocsUIZhCN from '@univerjs/docs-ui/locale/zh-CN';
import SheetsZhCN from '@univerjs/sheets/locale/zh-CN';
import SheetsUIZhCN from '@univerjs/sheets-ui/locale/zh-CN';
import SheetsFormulaUIZhCN from '@univerjs/sheets-formula-ui/locale/zh-CN';
import SheetsNumfmtUIZhCN from '@univerjs/sheets-numfmt-ui/locale/zh-CN';
import SheetsDataValidationZhCN from '@univerjs/sheets-data-validation/locale/zh-CN';

// 导入样式（注意顺序：design -> ui -> 其他）
import '@univerjs/design/lib/index.css';
import '@univerjs/ui/lib/index.css';
import '@univerjs/docs-ui/lib/index.css';
import '@univerjs/sheets-ui/lib/index.css';
import '@univerjs/sheets-formula-ui/lib/index.css';
import '@univerjs/sheets-numfmt-ui/lib/index.css';

// 字段类型编码 → 控件类型 / 中文标签的单一来源（浏览按钮 = fieldHtmlType 3）
import { mapFieldToControlType, resolveBrowserType } from '@/components/FormMode/fieldTypes';
// 元素图标 + 名称 + 内容摘要的单一来源（设计器单元格显示值，插入/加载/重建/编辑共用）
import {
  ELEMENT_META,
  ELEMENT_INLINE_CONTENT_FIELD,
  isElementInlineEditable,
  elementDisplayValue,
  parseElementInlineContent,
} from '../elementSchema';

/** 设计态公式格只显示公式标记（E9 风格）；原始表达式在公式弹窗 / 配置里查看 */
const FORMULA_DISPLAY_MARKER = 'ƒx 公式';

/**
 * 字段公式的原始表达式（${字段名}）不能交给 Univer 求值，否则显示 #VALUE!。
 * 设计态单元格只显示标记；原始表达式仍完整保存在 formulaCfg / cell.f。
 */
const toDesignerFormulaDisplay = (_expr?: string): string => FORMULA_DISPLAY_MARKER;

/** 把保存的边框线型归一为 Univer BorderStyleTypes 数字枚举 */
const toUniverBorderStyle = (value: any): number => {
  if (typeof value === 'number') return value >= 0 && value <= 13 ? value : 1;
  const map: Record<string, number> = {
    none: 0, thin: 1, hair: 2, dotted: 3, dashed: 4, dashdot: 5, dashdotdot: 6,
    double: 7, medium: 8, mediumdashed: 9, mediumdashdot: 10, mediumdashdotdot: 11,
    slantdashdot: 12, thick: 13,
  };
  const key = String(value ?? '').replace(/[-_\s]/g, '').toLowerCase();
  return map[key] ?? 1;
};

/**
 * 将保存的单元格样式（IStyleData）应用到 range。
 * 逐个属性还原，单属性失败不影响整表加载。覆盖：字体(ff/fs/cl)、粗体/斜体/下划线/删除线(bl/it/ul/st)、
 * 背景(bg)、水平/垂直按(ht/vt)、自动换行(tb)、四边框(bd)。
 */
const applyCellStyle = (range: any, style: any) => {
  if (!range || !style || typeof style !== 'object') return;
  const safe = (fn: () => void) => {
    try { fn(); } catch { /* 单个样式属性失败不影响整体加载 */ }
  };
  if (style.bd && typeof range.setBorder === 'function') {
    ([['t', 'top'], ['r', 'right'], ['b', 'bottom'], ['l', 'left']] as [string, string][]).forEach(([key, type]) => {
      const side = style.bd?.[key];
      if (!side) return;
      const borderStyle = toUniverBorderStyle(side.s ?? side.style ?? 1);
      const color = side.cl?.rgb || side.color || '#000000';
      safe(() => range.setBorder(type, borderStyle, color));
    });
  }
  if (style.bl !== undefined && style.bl !== null) safe(() => range.setFontWeight(style.bl ? 'bold' : 'normal'));
  if (style.it !== undefined && style.it !== null) safe(() => range.setFontStyle(style.it ? 'italic' : 'normal'));
  if (style.ul && style.ul.s) safe(() => range.setFontLine('underline'));
  else if (style.ul !== undefined) safe(() => range.setFontLine('none'));
  if (style.st && style.st.s) safe(() => range.setFontLine('line-through'));
  if (style.ff) safe(() => range.setFontFamily(style.ff));
  if (style.fs) safe(() => range.setFontSize(style.fs));
  if (style.cl && style.cl.rgb) safe(() => range.setFontColor(style.cl.rgb));
  if (style.bg && style.bg.rgb) safe(() => range.setBackgroundColor(style.bg.rgb));
  // Univer 的 HorizontalAlign/VerticalAlign 是「数字枚举」（0=未指定/left 1=left 2=center 3=right…；
  // VT: 1=top 2=middle 3=bottom）。但 Facade 的 setHorizontalAlignment 只接受字符串，且右按叫 'normal'
  // （见 facade.js 的 transformFacadeHorizontalAlignment：left/center/normal 三分支，default 抛错）。
  // 保存的 s.ht 是数字，若原样传入会被 transform 抛错并被 safe() 静默吞掉 → 刷新加载后按丢失。
  // 因此此处必须把数字枚举映射为 Facade 接受的字符串。
  if (style.ht) {
    const htMap: Record<number, string> = { 1: 'left', 2: 'center', 3: 'normal', 4: 'normal', 5: 'normal', 6: 'normal' };
    const ht = typeof style.ht === 'number' ? (htMap[style.ht] || 'left') : String(style.ht).toLowerCase();
    safe(() => range.setHorizontalAlignment(ht));
  }
  if (style.vt) {
    const vtMap: Record<number, string> = { 1: 'top', 2: 'middle', 3: 'bottom' };
    const vt = typeof style.vt === 'number' ? (vtMap[style.vt] || 'top') : String(style.vt).toLowerCase();
    safe(() => range.setVerticalAlignment(vt));
  }
  if (typeof style.tb !== 'undefined') safe(() => range.setWrap(!!style.tb));
};

// ──────────────────────────────────────
// 字段类型常量 - 与 FieldPalette 保持一致
// 参照迁移文档 §6.2 数据验证类型映射
// ──────────────────────────────────────
const FIELD_TYPE_META = {
  label:     { label: '标签',     category: '静态文本', validationType: null },
  text:      { label: '单行文本', category: '基础字段', validationType: 'textLength', maxLength: 200 },
  textarea:  { label: '多行文本', category: '文本字段', validationType: 'textLength', maxLength: 4000 },
  number:    { label: '数字',     category: '基础字段', validationType: 'decimal' },
  wholeNumber: { label: '整数',   category: '基础字段', validationType: 'wholeNumber' },
  date:      { label: '日期',     category: '基础字段', validationType: 'date' },
  datetime:  { label: '日期时间', category: '基础字段', validationType: 'date' },
  select:    { label: '下拉框',   category: '选择字段', validationType: 'list' },
  checkbox:  { label: '复选框',   category: '选择字段', validationType: 'checkbox' },
  radio:     { label: '单选框',   category: '选择字段', validationType: 'list' },
  // 浏览按钮（人力资源 / 多人力资源 / 部门 / 角色 …）：细类由 fieldMeta.browserType 决定
  browser:   { label: '浏览按钮', category: '选择字段', validationType: null },
  attachment:{ label: '附件',     category: '高级字段', validationType: null },
  richtext:  { label: '富文本',   category: '文本字段', validationType: 'textLength', maxLength: 65535 },
  group:     { label: '分组框',   category: '布局字段', validationType: null },
  custom:    { label: '自定义',   category: '高级字段', validationType: 'custom' },
} as const;

type FieldType = keyof typeof FIELD_TYPE_META;

/** 初始化向导：把样式主色调稀释成浅色底纹 */
const lightenHexForInit = (hex: string | undefined, ratio = 0.75): string => {
  const raw = String(hex || '#2c5282').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return '#eef4fb';
  const blend = (v: number) => Math.round(v + (255 - v) * ratio);
  const r = blend(parseInt(raw.slice(0, 2), 16));
  const g = blend(parseInt(raw.slice(2, 4), 16));
  const b = blend(parseInt(raw.slice(4, 6), 16));
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
};

/**
 * 字段元数据接口 - 对应 PropertyPanel 所有配置项
 * 参照迁移文档 §4.3 单元格操作 API 映射 + §6 数据验证
 */
interface FieldMeta {
  fieldId?: string | number;
  fieldName: string;
  fieldLabel: string;
  fieldType: FieldType;
  /** 单元格类型：
   *  - label=静态标签文本（仅展示，不可输入）
   *  - field=数据绑定字段（可输入）
   *  - detailTableMarker=主表中的「明细表标记」格（点击打开该明细表的独立 Excel 画布）
   */
  cellType?: 'label' | 'field' | 'detailTableMarker' | 'element';
  /** 所属明细表索引（>0）：明细字段归属的明细表序号；detailTableMarker 用它定位打开哪个明细画布 */
  detailTable?: number;
  /** 元素格类型（≈ 既有规范 etype）：image/text/link/multilang/iframe/tab/note/barcode/portal 等 */
  elementType?: string;
  /** 元素格配置（≈ 既有规范 jsonparam）：各元素类型的专属属性集合 */
  elementConfig?: Record<string, any>;
  /** 后端字段类型（fieldHtmlType）：1文本 2多行文本 3浏览按钮 4选择框 5附件 6复选框 7特殊字段 8布局组件 */
  fieldHtmlType?: number;
  /** 后端字段细类（fieldType 数值）；fieldHtmlType=3 时即浏览按钮类型（1人力资源 / 161多人力资源 …） */
  fieldTypeNum?: number;
  /** 浏览按钮类型（browType，优先级高于 fieldTypeNum） */
  browserType?: number;
  required: boolean;
  readonly: boolean;
  /** 字段属性：0=不显示 1=只读 2=可编辑 3=必填（参照 既有规范 fieldAttrMap） */
  fieldAttr?: number;
  /** 禁止手工编辑（onlyShow）：显示但不可手动修改；仅 可编辑(2)/必填(3) 有效 */
  onlyShow?: boolean;
  defaultValue?: string;
  placeholder?: string;
  length?: number;
  tooltip?: string;
  /** 下拉/单选选项列表 */
  options?: { label: string; value: string }[];
  /** 验证规则（扩展字段）- 参照迁移文档 §6.1 */
  validationRule?: {
    type: string;
    operator?: string;
    formula1?: string;
    formula2?: string;
    allowBlank?: boolean;
    showInputMessage?: boolean;
    inputMessage?: string;
    showErrorMessage?: boolean;
    errorMessage?: string;
    errorTitle?: string;
    };
    }

    /** 字段类型 → 单元格图标前缀（仅设计器内可视化用） */
    const FIELD_ICON_MAP: Record<string, string> = {
    label: '',
    text: '📝',
    textarea: '',
    number: '🔢',
    wholeNumber: '🔢',
    date: '📅',
    datetime: '',
    select: '🔽',
    checkbox: '☑️',
    radio: '',
    browser: '👤',
    attachment: '📎',
    richtext: '📝',
    group: '📦',
    custom: '⚙️',
    };

    /** 受保护（锁定）单元格的视觉样式：灰底 + 灰字，表示不可手动编辑 */
    /**
     * 字段「初始状态」的属性：新放置字段一律回到「可编辑」(2)。
     * 不写入 fieldAttr 时 applyFieldAttrStyle 会落到灰底（视觉等同只读），
     * 用户拖入新字段却看到灰色底，会误以为不可编辑 —— 故显式给初始值。
     */
    const INITIAL_FIELD_ATTR = 2;
    const LOCKED_CELL_BG = '#f0f0f0';
    const LOCKED_CELL_FONT = '#8c8c8c';

    /**
     * 特殊字段属性归一化（参照 既有规范 setFieldPro 的特例分支）。
     * 既有规范 约定字段ID：-1 标题 / -4 签字意见 / -9 打印次数 / -10 密级。
     * 这些负数为约定值，普通字段不会命中；命中时按规则改写，未命中原样返回（前向兼容）。
     */
    const SPECIAL_FIELD_ID = { TITLE: -1, SIGN: -4, PRINT_COUNT: -9, SECRECY: -10 };
    const normalizeFieldAttr = (meta: any, attr: number): number => {
      const fid = Number(meta?.fieldId);
      if (fid === SPECIAL_FIELD_ID.SIGN || fid === SPECIAL_FIELD_ID.PRINT_COUNT) return 1; // 签字意见/打印次数：只能只读
      if ((fid === SPECIAL_FIELD_ID.SECRECY || fid === SPECIAL_FIELD_ID.TITLE) && attr === 2) return 3; // 密级/标题：可编辑自动升为必填
      if (meta?.fieldType === 'position' && attr === 3) return 2; // 位置字段：无必填态，降为可编辑
      return attr;
    };

    /**
     * 字段单元格视觉样式（唯一决策点，参照 既有规范 getCellFieldImage）
     * 背景色由 fieldAttr 唯一决定，label 标签格不应用背景色：
     *   1=只读 → 灰底灰字   2=可编辑 → 无底色黑字（透出网格线）   3=必填 → 浅红底黑字
     *   setCellField 与 setFieldAttr 共用此函数，避免两处上色逻辑不一致导致"切不回去"。
     */
    const applyFieldAttrStyle = (range: any, meta: FieldMeta) => {
      if (!range || !meta || meta.cellType !== 'field') return;
      let bg = LOCKED_CELL_BG;
      let font = LOCKED_CELL_FONT;
      if (meta.fieldAttr === 1) {
        bg = '#f5f5f5'; font = '#999999';
      } else if (meta.fieldAttr === 2) {
        // 可编辑字段不铺白底：Univer 网格线画在单元格底色之下，白底会把网格线盖掉。
        bg = ''; font = '#000000';
      } else if (meta.fieldAttr === 3) {
        bg = '#fff1f0'; font = '#000000';
      } else if (meta.fieldAttr === 0) {
        // 不显示：设计态淡化占位（运行时不渲染该字段）
        bg = '#fafafa'; font = '#c0c0c0';
      }
      try {
        range.setBackground(bg);
        range.setFontColor(font);
      } catch (e) {
        console.warn('[applyFieldAttrStyle] 设置样式失败', e);
      }
    };

    /**
     * 「结构化单元格」判定：绑定表单结构、**不可编辑/复制**的格子类型。
     *
     * 仅两类：
     *  - field：字段格（主表字段、以及各明细子画布内的明细字段，均为 cellType='field'，
     *    仅靠 detailTable>0 区分归属明细表）
     *  - detailTableMarker：主画布上的「明细表标记」格（打开对应明细子画布的入口按钮）
     *
     * 复制这两类格子都会产生重复绑定 / 重复的明细表入口，因此：
     * 右键菜单置灰、Ctrl+C 拦截、粘贴兜底清理、Univer 编辑态拦截都统一以此为准。
     *
     * 元素(element)格按 isElementInlineEditable 分流（单一判定见 elementSchema）：
     *  - 可内联编辑（note/detailTitle/detailTail/sumName/serialNum/barcode）：允许在单元格上
     *    直接编辑，结果由 saveLayoutData 回写 elementConfig，故不拦截编辑态；
     *  - 配置型（link/text/multilang/image/iframe/portal/tab）：标记保持稳定，
     *    双击弹配置框 / 属性面板改内容，仍拦截编辑态，避免用户随手改坏标记文本。
     *
     * 标签(label)格不在此列。
     */
    const isStructuredCellMeta = (meta: any): boolean => {
      if (!meta) return false;
      if (meta.cellType === 'field' || meta.cellType === 'detailTableMarker') return true;
      if (meta.cellType === 'element') {
        return !isElementInlineEditable(String(meta.elementType || ''));
      }
      return false;
    };

    /**
     * 结构化单元格的展示名（用于提示文案）：
     * 字段格取 fieldName，明细表标记格取 fieldLabel（明细标记的 fieldName 为空）。
     */
    const structuredCellName = (meta: any): string => {
      if (!meta) return '';
      if (meta.cellType === 'detailTableMarker') {
        return meta.fieldLabel || `明细表${meta.detailTable ?? ''}`;
      }
      return meta.fieldName || '';
    };

    /** 字段是否被某条公式配置为写入目标（按 destField=字段名 判定） */
    const isFormulaTargetField = (
      fieldName: string,
      cfgMap?: Record<string, FormulaConfig[]> | null,
      scanOtherCanvases = true,
    ): boolean => {
      const name = normalizeFormulaFieldName(fieldName);
      if (!name) return false;
      const hasInMap = (map?: Record<string, FormulaConfig[]> | null): boolean => Object.values(map || {}).some(
        (list) => list?.some((c) => formulaFieldNames(c).includes(name)),
      );
      if (hasInMap(cfgMap)) return true;
      // 主表画布的公式目标字段可能位于明细表/页签子画布，需扫描全部存活实例；
      // 但子画布（明细表/页签）是各自独立的数据，不能继承其它画布的（fx）标记。
      if (!scanOtherCanvases) {
        // 子画布自己的公式目标仍要显示（fx）：只取当前桥接的子画布配置，
        // 不扫描主画布或其它页签/明细表，避免跨画布误标。
        const activeGrid: any = (window as any)?.univerExcelGrid;
        return !!(activeGrid?.isDetailCanvas && hasInMap(activeGrid?.formulaCfgMapRef?.current));
      }
      if (hasInMap(getActiveFormulaCfgMap())) return true;
      return __univerActiveStack.some((inst) => hasInMap(inst?.formulaCfgMapRef?.current));
    };

    /**
    * 计算单元格的期望显示值（设计器写入单元格的内容）
    * - 标签(cellType=label)：标签文字，静态说明文本
    * - 字段(cellType=field)：图标 + ${字段名} 占位符，标记数据绑定；公式目标字段追加（fx）
    */
    const getCellDisplayValue = (
      meta: FieldMeta,
      cfgMap?: Record<string, FormulaConfig[]> | null,
      scanOtherCanvasesOverride?: boolean,
    ): string => {
    if (meta.cellType === 'detailTableMarker') {
      return meta.fieldLabel || `明细表${meta.detailTable ?? ''}`;
    }
    if (meta.cellType === 'label') {
      return meta.fieldLabel || meta.fieldName || '';
    }
    // 元素格（「插入」类，≈ 既有规范 扩展控件）：显示「图标 名称」或「图标 名称：内容摘要」。
    // 插入 / 加载还原 / 防篡改自愈 / 保存校验都必须用同一份 elementDisplayValue，
    // 否则 loadLayoutData 按 fieldMeta 重建时会丢图标或丢内容。
    // 内容取自 elementConfig（可在单元格上直接编辑，保存时回写）。
    if (meta.cellType === 'element') {
      return elementDisplayValue(
        String((meta as any).elementType || ''),
        (meta as any).elementConfig || {},
      );
    }
    const typeIcon = FIELD_ICON_MAP[meta.fieldType] ?? '📝';
    // 字段属性图标（参照 既有规范 viewAttr）：0=不显示🚫 1=只读🔒 3=必填⚠️；2=可编辑不额外加图标
    const attrIcon = meta.fieldAttr === 1 ? '🔒' : meta.fieldAttr === 3 ? '⚠️' : meta.fieldAttr === 0 ? '🚫' : '';
    const iconPart = [attrIcon, typeIcon].filter(Boolean).join(' ');
    // 按 cfgMap 反查所属实例，确定是主画布还是明细/页签子画布（模块级工具取不到组件 prop）。
    // 子画布是独立数据，不能继承其它画布公式配置的（fx）标记。
    const topInst = __univerActiveStack[__univerActiveStack.length - 1];
    const ownerInst = cfgMap
      ? __univerActiveStack.find((inst) => inst?.formulaCfgMapRef?.current === cfgMap)
      : null;
    // window 桥接的当前实例作为兜底（子画布初始化早于激活栈登记时栈可能为空）
    const activeIsDetail = !!(window as any)?.univerExcelGrid?.isDetailCanvas;
    const scanOtherCanvases = scanOtherCanvasesOverride !== undefined
      ? scanOtherCanvasesOverride
      : (ownerInst ? !ownerInst.isDetailCanvas : !(topInst?.isDetailCanvas || activeIsDetail));
    const fxSuffix = isFormulaTargetField(
      String(meta.fieldName || ''),
      cfgMap,
      scanOtherCanvases,
    ) ? '（fx）' : '';
    const placeholder = `\${${meta.fieldName}}${fxSuffix}`;
    return iconPart ? `${iconPart} ${placeholder}` : placeholder;
    };

    /** 剥离单元格值中的图标前缀（覆盖全部象形符号，含 ☑️、⚙️） */
    const stripFieldIcon = (value: string): string =>
    value.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();

    /**
    * 判断单元格当前值是否与字段元数据匹配
    * （用于保存校验与防篡改拦截：被改成其他内容即视为不匹配）
    */
    const isCellValueMatchMeta = (value: unknown, meta: FieldMeta): boolean => {
    const actual = String(value ?? '');
    const expected = getCellDisplayValue(meta);
    return actual === expected || stripFieldIcon(actual) === stripFieldIcon(expected);
    };

/**
 * 单元格数据结构 - 参照迁移文档 §9 JSON 序列化格式
 * 支持 SpreadJS 兼容格式 + Univer 原生格式
 */
/** 样式来源：区分用户显式配置与设计期属性色，避免预览把用户配色误过滤 */
type StyleSource = Partial<Record<'bg' | 'color' | 'border' | 'font' | 'align' | 'size', 'user' | 'design'>>;

/** 区域样式作用范围：单元格按 1×1 处理；明细表画布中的 sheet 即当前明细表 */
export type AreaStyleScope = 'cell' | 'range' | 'sheet' | 'detail';

/** 区域样式配置：未提供的项不改动，提供 null 表示清除/恢复默认 */
export interface AreaStyleConfig {
  backgroundColor?: string | null;
  fontFamily?: string | null;
  fontSize?: number | null;
  fontColor?: string | null;
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strike?: boolean | null;
  horizontalAlign?: 'left' | 'center' | 'right' | null;
  verticalAlign?: 'top' | 'middle' | 'bottom' | null;
  wrap?: boolean | null;
  border?: {
    preset?: 'all' | 'outside' | 'none' | 'custom';
    style?: string | number;
    color?: string;
    top?: boolean;
    right?: boolean;
    bottom?: boolean;
    left?: boolean;
  };
  rowHeight?: number | null;
  columnWidth?: number | null;
}

interface CellDataItem {
  v: string | number | boolean | null;  // 单元格显示值
  m?: string;                            // 原始值（SpreadJS 兼容）
  t?: number;                            // 单元格类型标记
  s?: any;                               // 单元格样式（IStyleData，含字体/背景/按/边框等）
  styleSource?: StyleSource;             // 样式来源标记（可选，旧布局无此字段）
  fieldMeta?: FieldMeta;                 // 字段元数据
  tag?: string;                          // 自定义标签
}

/**
 * 工作表布局数据结构 - 参照迁移文档 §9.1
 * Univer JSON 格式
 */
interface SheetLayoutData {
  id: string;
  name: string;
  cellData: Record<string, Record<string, CellDataItem>>;
  rowCount: number;
  colCount: number;
  rowData?: Record<string, { h: number }>;
  columnData?: Record<string, { w: number }>;
  /** 合并单元格信息：保留 Excel 网格布局（预览还原合并单元格） */
  mergedCells?: { row: number; col: number; rowSpan: number; colSpan: number }[];
}

/**
 * 工作簿布局数据结构 - 参照迁移文档 §9.1
 */
interface WorkbookLayoutData {
  id: string;
  name?: string;
  sheetOrder: string[];
  sheets: Record<string, SheetLayoutData>;
  version: string;
  // SpreadJS 兼容字段（§9.2）
  spreadCompat?: {
    version?: string;
    data?: { dataTable: any[][] };
  };
}

/**
 * 主表 → 明细表「标记」模型（按formmode/exceldesign）：
 *  - 主表画布插入一颗「明细表标记」格（cellType=detailTableMarker，携带 detailTable 序号）；
 *  - 点击该标记 → 打开该明细表的独立 Excel 画布（由父组件用单独的 UniverExcelGrid 实例承载）；
 *  - 各明细表有自己的 layoutData，随主布局的 detailTables[idx] 一并持久化；
 *  - 列宽/列序在各自的画布内由 Univer 原生列宽 + 物理列序维护。
 */

interface UniverExcelGridProps {
  sheetName: string;
  layoutData: any;
  onLayoutChange: (data: any) => void;
  formId?: string;
  /**
   * 自定义函数（后端 workflow_formula）：注册到 Univer 引擎后，
   * 设计态画布里的公式也能调用自定义函数（否则显示 #NAME?）。
   */
  customFunctions?: CustomFormula[];
  /** 待放置字段（从 FieldPalette 选中） */
  pendingField?: any;
  /**
   * 空布局初始化：按字段面板顺序把每个字段的「标签 + 字段」逐行写入画布（A列标签 / B列字段）。
   * 仅流程设计器「显示模板 → 初始化」入口传入；已有字段的布局不会重复写入。
   */
  autoInitFields?: any[];
  /** 初始化向导配置：columns / fieldAttrs（显示、可编辑、必填、禁止手工编辑、独占一行） */
  autoInitConfig?: any;
  /** 悬停字段（从 FieldPalette hover）→ 高亮对应单元格 */
  hoveredField?: any;
  /**
   * 布局模板类型（参照 既有规范 layouttype）：
   *   1=新建 / 2=编辑 → 可编辑模板（字段属性按字段设置生效）
   *   0=显示 / 3=监控 / 4=打印 → 只读模板（加载时所有字段强制只读，对应 既有规范 resumeSheetData:808）
   * 不传则回退读 data.layoutType，再无则视为可编辑模板。
   */
  layoutType?: number | string;
  /** 直接声明只读（如预览态），优先级高于 layoutType */
  readOnly?: boolean;
  /**
   * 点击主表中的「明细表标记」格时触发（参数为该标记的 detailTable 序号），
   * 由父组件打开对应明细表的独立 Excel 画布。
   */
  onDetailMarkerOpen?: (detailTableIdx: number) => void;
  /**
   * 主表中的「明细表标记」格被删除（整行/整列删除、清空内容、快捷键删除等均会触发）时回调，
   * 参数为被删标记的 detailTable 序号；由父组件级联清理对应的 detailTables[idx]，
   * 避免「孤儿明细表」（标记没了但子画布布局还在，数据关联失效）。
   */
  onDetailMarkerRemoved?: (detailTableIdx: number) => void;
  /**
   * 是否为「明细表子画布」实例：true 时明细字段按普通字段落格（不再重定向到标记），
   * 并配合 FieldPalette 的 detailTableFilterIdx 只展示该明细表的字段。
   */
  isDetailCanvas?: boolean;
  /**
   * 是否继承其它画布（主画布）的公式目标标记（fx）。
   * 明细表子画布属于同一份表单数据，应为 true（默认）；页签是独立数据，传 false。
   */
  inheritFormulaTargets?: boolean;
  /** 子画布模式下，仅渲染该序号对应的明细表字段（用于筛选 FieldPalette） */
  detailTableFilterIdx?: number;
  /**
   * 双击主表中「标签页」元素格时触发（参数为该格坐标 row/col），
   * 由父组件打开对应标签页的独立子画布（按`CellDoubleClick`：spread.bind）。
   * 父组件的 handleCellDoubleClick 内部仅对标签页格生效，其余格 no-op，故可安全全局回调。
   */
  onCellDoubleClick?: (row: number, col: number, gridApi?: any) => void;
  /**
   * 传入时为「本实例」注册自定义 ribbon（模板/格式/插入/字段属性/明细表 5 个页签）。
   * 子画布（标签页/明细表）必须传，否则这些自定义功能不会出现在子画布上；
   * 主画布由 ExcelDesign 的轮询定时器统一注册，可不传。
   */
  ribbonOptions?: any;
  /**
   * 字段面板的完整字段定义。插入公式时如目标字段尚未放到画布，
   * 用这里的定义自动落格（主表/明细表按 detailTable 筛选）。
   */
  allFieldDefs?: any[];
}

// 稳定序列化：递归排序 key，保证「内容相同但引用/插入顺序不同」的两个对象得到相同字符串。
// 用于判断「layoutData 的回流变化是否由本组件自身保存产生」：父组件 handleLayoutChange 会把我们
// 保存的数据包进 {...data, detailTables} 新对象（引用不等），纯引用比较会失效 → 触发不必要的整表重载死循环。
const stableStringify = (obj: any): string => {
  const sortKeys = (o: any): any => {
    if (o === null || o === undefined || typeof o !== 'object') return o;
    if (Array.isArray(o)) return o.map(sortKeys);
    const out: any = {};
    Object.keys(o)
      .sort()
      .forEach((k) => { out[k] = sortKeys(o[k]); });
    return out;
  };
  try {
    return JSON.stringify(sortKeys(obj));
  } catch {
    return '';
  }
};

// 剔除父组件注入的「子画布布局」（detailTables 明细表 / tabTables 页签独立表 /
// tabDetailTables 页签各自的明细表，均由父组件维护，不属主表自保存内容），
// 使自保存内容与回流 prop 在比较时只针对主表布局。
//
// ⚠️ 必须同时剔除 tabTables：父组件 handleLayoutChange 会把主画布数据包进
//    {...data, detailTables, tabTables}，只剔除 detailTables 会导致自保存签名永远失配
//    → 每次自保存都触发整表重载 → 重载清空 cellFieldMetaMap → 字段元数据全丢
//    → 保存出去的布局没有 fieldMeta（表现为「保存后字段全没了」）。
const stripParentInjected = (obj: any): any => {
  if (!obj || typeof obj !== 'object') return obj;
  const { detailTables, tabTables, tabDetailTables, ...rest } = obj;
  return rest;
};

// 从单元格显示值中提取字段名（占位符 `${字段名}` 中的内容）。用于保存自愈时判断
// 「当前单元格实际是哪一个字段的占位符」，从而把错位的元数据搬回正确坐标，而不是覆盖别的字段。
const extractFieldNameFromDisplay = (v: any): string | null => {
  if (v == null) return null;
  const m = String(v).match(/\$\{(.+?)\}/);
  return m ? m[1].trim() : null;
};

// ── 高性能单元格读取：直连工作表底层单元格矩阵，绕开 Facade ──
// 这是「加载/落位极卡」与「FRange 循环依赖」的共同根因修复，勿改回逐格 getRange：
// 本组件大量使用全表扫描（保存扫描、拖放查重、占位符搜索、命令后置自愈），
// 原实现逐格 sheet.getRange(r, c).getValue()，而每次 getRange 都是一次 redi 依赖解析：
//   ① 单次扫描 2600 格、buildFieldIndex 4.8 万格、scanForFieldCell 最多 60 万格；
//      加载时清空 2600 格会派发 2600 条命令，每条又触发一次这类扫描 → 累计上亿次解析 → 卡死。
//   ② 这些扫描常在命令执行回调中被触发，其中的 redi 解析极易成环并污染注入器
//      （典型表现：扫到某一格突然抛 FRange CircularDependencyError，之后全表操作皆崩）。
// 直连 _worksheet.getCellMatrix() 后为纯对象取值：零 redi 解析、极快、且完全免疫成环。
const readCellValueFast = (sheet: any, row: number, col: number): any => {
  if (!sheet) return undefined;
  try {
    const matrix = sheet._worksheet?.getCellMatrix?.();
    if (matrix) {
      const cd: any = matrix.getValue(row, col);
      return cd ? cd.v : undefined;
    }
  } catch {
    /* 矩阵不可用时回退 Facade */
  }
  try {
    return sheet.getRange(row, col).getValue();
  } catch {
    return undefined;
  }
};

// 把扫描上界收敛到工作表真实尺寸：避免用 1500×400 去扫只有 100×26 的表（白白多扫两个数量级）。
const clampSheetBounds = (sheet: any, maxR: number, maxC: number): [number, number] => {
  let r = maxR;
  let c = maxC;
  try {
    if (typeof sheet?.getMaxRows === 'function') r = Math.min(maxR, sheet.getMaxRows());
    if (typeof sheet?.getMaxColumns === 'function') c = Math.min(maxC, sheet.getMaxColumns());
  } catch {
    /* 取不到尺寸时保持原上界 */
  }
  return [r, c];
};

// 识别「结构性行/列增删」命令。Univer 不同入口/版本命令 id 形态差异极大，漏匹配会导致
// cellFieldMetaMap 不随内容平移 → 字段与内容错位、字段丢失（"增删行列后 Excel 丢字段"根因）。
// 覆盖两类：
//   ① 旧式/程序式：sheet.command.insert-row / remove-col / delete-rows-confirm ...
//   ② 右键菜单实际派发：sheet.command.insert-range-move-down-confirm（插入行→内容下移）
//                        sheet.command.insert-range-move-right-confirm（插入列）
//                        sheet.command.delete-range-move-up-confirm（删除行→内容上移）
//                        sheet.command.delete-range-move-left-confirm（删除列）
// ★ ② 的 id 中既无 "row" 也无 "col"，仅用 (row|col) 判断会漏掉 → Map 零平移 → 丢字段。
const isRowColStructuralCommand = (id: any): boolean =>
  typeof id === 'string' &&
  (/sheet\.command\.(remove|delete|insert)-(row|col)/i.test(id) ||
   /sheet\.command\.(insert|delete)-range-move-(down|up|right|left)/i.test(id));

// 在整表中按字段名搜索其占位符 ${name} 所在的单元格。
// 用于「删除前确认占位符是否真的消失」：插入/删除行列后 Map 坐标过期、旧坐标格变空，
// 若直接判删会把字段从 Excel 清掉（字段丢失 + 面板灰变黑），故先更大范围确认。
const scanForFieldCell = (sheet: any, name: string, maxR: number, maxC: number): { r: number; c: number } | null => {
  if (!sheet || !name) return null;
  const [br, bc] = clampSheetBounds(sheet, maxR, maxC);
  for (let r = 0; r < br; r++) {
    for (let c = 0; c < bc; c++) {
      const v: any = readCellValueFast(sheet, r, c);
      if (v == null || v === '') continue;
      if (extractFieldNameFromDisplay(v) === name) return { r, c };
    }
  }
  return null;
};

// 建立 字段名 -> 实际内容坐标 索引（首个出现为准），供 reconcile / prune 复用，避免重复全表扫描。
const buildFieldIndex = (sheet: any, maxR: number, maxC: number): Record<string, { r: number; c: number }> => {
  const idx: Record<string, { r: number; c: number }> = {};
  const [br, bc] = clampSheetBounds(sheet, maxR, maxC);
  for (let r = 0; r < br; r++) {
    for (let c = 0; c < bc; c++) {
      const v: any = readCellValueFast(sheet, r, c);
      if (v == null || v === '') continue;
      const fn = extractFieldNameFromDisplay(v);
      if (fn && !idx[fn]) idx[fn] = { r, c };
    }
  }
  return idx;
};

/**
 * Univer 弹层统一挂到 body：
 * 默认 popupRoot 生成在设计器容器内部，嵌入 AntD Modal 时右键菜单会被 modal-body 的
 * overflow:hidden 裁切。这里在初始化前确保 body 根节点存在，并通过 popupRootId 指定给它。
 */
const UNIVER_POPUP_ROOT_ID = 'formmode-univer-popup-root';
const ensureUniverPopupRoot = () => {
  const styleText = `
    #${UNIVER_POPUP_ROOT_ID} {
      position: fixed !important;
      inset: 0 !important;
      z-index: 1300 !important;
      overflow: visible !important;
      pointer-events: none !important;
    }
    #${UNIVER_POPUP_ROOT_ID} > * { pointer-events: auto !important; }
    .ant-app [id="${UNIVER_POPUP_ROOT_ID}"] { display: none !important; }
    /* Univer 原生右键菜单/子菜单默认 1070/1080，低于 AntD Modal 的 1200 */
    .univer-popup,
    section.univer-popup,
    [data-u-context-menu-submenu] {
      z-index: 1400 !important;
    }
    .univer-popup-mask { z-index: 1390 !important; }
    /* Univer 子菜单被挂到 body（不在 popupRoot 内），必须单独提高层级并允许鼠标事件 */
    body > div[class*="univer-z-["],
    body > section[class*="univer-z-["] {
      z-index: 1400 !important;
      pointer-events: auto !important;
    }
  `;
  let style = document.getElementById('formmode-univer-popup-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'formmode-univer-popup-style';
    document.head.appendChild(style);
  }
  style.textContent = styleText;
  let root = document.getElementById(UNIVER_POPUP_ROOT_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = UNIVER_POPUP_ROOT_ID;
    // 放到应用根节点之前，确保 document.getElementById 取到 body 级节点，
    // 而不是 Univer workbench 内部渲染的同 id 占位节点。
    document.body.prepend(root);
  }
  return root;
};

const UniverExcelGrid: React.FC<UniverExcelGridProps> = ({
  sheetName,
  layoutData,
  onLayoutChange,
  formId,
  customFunctions,
  pendingField,
  hoveredField,
  autoInitFields,
  autoInitConfig,
  layoutType,
  readOnly,
  onDetailMarkerOpen,
  onDetailMarkerRemoved,
  isDetailCanvas,
  inheritFormulaTargets = true,
  detailTableFilterIdx,
  onCellDoubleClick,
  ribbonOptions,
  allFieldDefs,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const univerRef = useRef<any>(null);
  const workbookRef = useRef<any>(null);
  // 本实例在「激活实例栈」中的记录：由 workbook 就绪的 useEffect 写入、init 的 cleanup 读取
  const activeInstRef = useRef<any>(null);
  // 公式格配置（按workflow_formula_htmllayout）：按 row_col 存**公式列表**（一条 Cell 可配多条公式），
  // 随 saveLayoutData 写入 cellData[r][c].formulaCfgs（全量数组）+ cellData[r][c].formulaCfg（首条，兼容旧读取方）
  const formulaCfgMapRef = useRef<Record<string, FormulaConfig[]>>({});
  // Univer 一次行列操作会派发多个结构命令；用 token 去重，避免元数据/公式引用被平移两次
  const structuralOpTokenRef = useRef<{ token: string; at: number } | null>(null);
  const allFieldDefsRef = useRef<any[]>(allFieldDefs || []);
  allFieldDefsRef.current = allFieldDefs || [];
  // 公式目标字段显示刷新（setCellField 定义后才赋值，供早期清理函数回调）
  const refreshFormulaTargetDisplayRef = useRef<(fieldName?: string) => void>(() => {});
  // 用户显式配置过样式的格子（含空白格）：保存时不能因无值而跳过
  const userStyledCellsRef = useRef<Set<string>>(new Set());
  const styleSourceRef = useRef<Record<string, StyleSource>>({});
  const [workbook, setWorkbook] = useState<any>(null);
  const [initialized, setInitialized] = useState<boolean>(false);
  // 自定义函数注册的注销句柄（重新注册前先注销旧的，避免同名函数重复注册）
  const customFnDisposeRef = useRef<(() => void) | null>(null);

  // ──────────────────────────────────────────────
  // 自定义函数注册到 Univer 引擎
  // ──────────────────────────────────────────────
  // 设计态画布里公式由 Univer 引擎求值；引擎不认识自定义函数名时会算成 #NAME?。
  // 故把后端 workflow_formula 的自定义函数注册进引擎：
  //   · FUniver.registerFunction({ calculate }) 内部会 debounce 触发一次 forceCalculation，
  //     因此注册完（含新增/修改自定义函数后重新注册）画布公式会自动重算，无需手动刷新；
  //   · customFunctions 变化时先注销旧注册再注册新注册，避免同名函数重复注册。
  useEffect(() => {
    const fUniver = fUniverRef.current;
    if (!initialized || !fUniver) return;
    customFnDisposeRef.current?.();
    customFnDisposeRef.current = registerCustomFunctionsToUniver(fUniver, customFunctions);
    return () => {
      customFnDisposeRef.current?.();
      customFnDisposeRef.current = null;
    };
  }, [initialized, customFunctions]);
  const [initError, setInitError] = useState<string>('');
  const sheetRef = useRef<any>(null);
  const { message } = App.useApp();

  // ──────────────────────────────────────
  // 字段悬停高亮状态
  // ──────────────────────────────────────
  const [hoveredCell, setHoveredCell] = useState<{ row: number; col: number } | null>(null);
  const [hoverStyle, setHoverStyle] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [hoverVisible, setHoverVisible] = useState(false);
  const hoverTimerRef = useRef<any>(null);

  /** 计算单元格在画布容器中的绝对定位，供悬停/拖拽提示共用 */
  const computeCellOverlayStyle = useCallback((row: number, col: number) => {
    if (!workbook) return null;
    const sheet = sheetRef.current;
    if (!sheet) return null;

    let rect: any = null;
    if (typeof sheet.getCellRect === 'function') {
      rect = sheet.getCellRect(row, col);
    }
    if (!rect) {
      let left = 0;
      for (let c = 0; c < col; c++) {
        const w = typeof sheet.getColumnWidth === 'function' ? sheet.getColumnWidth(c) : 73;
        left += w && w > 0 ? w : 73;
      }
      let top = 0;
      for (let r = 0; r < row; r++) {
        const h = typeof sheet.getRowHeight === 'function' ? sheet.getRowHeight(r) : 24;
        top += h && h > 0 ? h : 24;
      }
      const width = (typeof sheet.getColumnWidth === 'function' ? sheet.getColumnWidth(col) : 73) || 73;
      const height = (typeof sheet.getRowHeight === 'function' ? sheet.getRowHeight(row) : 24) || 24;
      rect = { left, top, width, height };
    }

    const canvasEl = containerRef.current?.querySelector('canvas');
    let offsetX = 0;
    let offsetY = 0;
    if (canvasEl && containerRef.current) {
      const canvasRect = canvasEl.getBoundingClientRect();
      const containerRect = containerRef.current.getBoundingClientRect();
      offsetX = canvasRect.left - containerRect.left + (containerRef.current.scrollLeft || 0);
      offsetY = canvasRect.top - containerRect.top + (containerRef.current.scrollTop || 0);
    }
    return {
      left: rect.left + offsetX,
      top: rect.top + offsetY,
      width: rect.width,
      height: rect.height,
    };
  }, [workbook]);

  // 监听 hoveredField 变化 → 找到对应单元格 → 计算位置
  useEffect(() => {
    // 清除之前的定时器
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }

    if (!hoveredField || !workbook) {
      // 鼠标离开字段 → 先触发 opacity 过渡隐藏，等待过渡完成后再移除 DOM
      // 这样 CSS transition 才能播放淡出动画
      setHoverStyle((prev) => prev ? { ...prev } : null); // 保持位置不变
      hoverTimerRef.current = setTimeout(() => {
        setHoverVisible(false);
        setHoveredCell(null);
      }, 350); // 等待过渡完成（0.3s + 50ms 余量）
      return;
    }

    // 搜索 cellFieldMetaMap 找到匹配的单元格
    const fieldId = hoveredField.id;
    let foundCell: { row: number; col: number } | null = null;

    for (const [cellKey, meta] of Object.entries(cellFieldMetaMap.current)) {
      const metaFieldId = (meta as any).fieldId || (meta as any).id;
      if (metaFieldId === fieldId || metaFieldId === String(fieldId)) {
        const [r, c] = cellKey.split('_').map(Number);
        if (!isNaN(r) && !isNaN(c)) {
          foundCell = { row: r, col: c };
          break;
        }
      }
    }

    if (foundCell) {
      setHoveredCell(foundCell);
      // 计算位置在下一帧（等 hoveredCell 更新）
    } else {
      setHoveredCell(null);
      // 先触发淡出过渡
      hoverTimerRef.current = setTimeout(() => {
        setHoverVisible(false);
      }, 350);
    }
  }, [hoveredField, workbook]);

  // 当 hoveredCell 变化时，计算位置
  useEffect(() => {
    if (!hoveredCell) return;
    try {
      const newStyle = computeCellOverlayStyle(hoveredCell.row, hoveredCell.col);
      if (newStyle) {
        setHoverStyle(newStyle);
        if (!hoverVisible) setHoverVisible(true);
      }
    } catch (e) {
      console.warn('[Hover] 计算单元格位置失败:', e);
    }
  }, [hoveredCell, hoverVisible, computeCellOverlayStyle]);

  // ──────────────────────────────────────
  // 字段类型 → 数据验证规则映射
  // 参照迁移文档 §6.2 验证类型映射表
  // ──────────────────────────────────────
  const buildValidationRule = useCallback((fieldMeta: FieldMeta) => {
    const { fieldType, required, options } = fieldMeta;
    const meta = FIELD_TYPE_META[fieldType as FieldType];
    if (!meta || !meta.validationType) return null;

    switch (meta.validationType) {
      // SpreadJS: CellValidationType.list → Univer: DataValidationType.LIST (§6.2)
      case 'list':
        return {
          type: 'list',
          formula1: options?.map(o => o.label).join(',') || '',
          allowBlank: !required,
          showErrorMessage: true,
          errorMessage: `请从列表中选择有效值`,
          errorTitle: '输入无效',
        };
      // SpreadJS: CellValidationType.decimal → Univer: DataValidationType.DECIMAL (§6.2)
      case 'decimal':
        return {
          type: 'decimal',
          allowBlank: !required,
          showErrorMessage: true,
          errorMessage: '请输入有效数字',
          errorTitle: '输入无效',
        };
      // SpreadJS: CellValidationType.wholeNumber → Univer: DataValidationType.WHOLE_NUMBER (§6.2)
      case 'wholeNumber':
        return {
          type: 'wholeNumber',
          operator: 'between',
          formula1: '0',
          formula2: '999999999',
          allowBlank: !required,
          showErrorMessage: true,
          errorMessage: '请输入有效整数',
          errorTitle: '输入无效',
        };
      // SpreadJS: CellValidationType.textLength → Univer: DataValidationType.TEXT_LENGTH (§6.2)
      case 'textLength':
        return {
          type: 'textLength',
          operator: 'lessThanOrEqual',
          formula1: String(fieldMeta.length || meta.maxLength || 200),
          allowBlank: !required,
          showErrorMessage: true,
          errorMessage: `输入内容不能超过 ${fieldMeta.length || meta.maxLength || 200} 个字符`,
          errorTitle: '输入无效',
        };
      // SpreadJS: CellValidationType.dateTime → Univer: DataValidationType.DATE (§6.2)
      case 'date':
        return {
          type: 'date',
          allowBlank: !required,
          showErrorMessage: true,
          errorMessage: '请输入有效日期（格式：YYYY-MM-DD）',
          errorTitle: '输入无效',
        };
      // SpreadJS: CellValidationType.custom → Univer: DataValidationType.FORMULA (§6.2)
      case 'custom':
        return {
          type: 'custom',
          formula1: fieldMeta.validationRule?.formula1 || '',
          allowBlank: !required,
          showErrorMessage: true,
          errorMessage: fieldMeta.validationRule?.errorMessage || '输入不符合自定义规则',
          errorTitle: fieldMeta.validationRule?.errorTitle || '输入无效',
        };
      case 'checkbox':
        return null; // 复选框无需验证
      default:
        return null;
    }
  }, []);

  // ──────────────────────────────────────
  // 字段类型 → 单元格样式映射
  // 参照迁移文档 §8 样式系统迁移
  // ──────────────────────────────────────
  const buildCellStyle = useCallback((fieldMeta: FieldMeta): any => {
    const style: any = {};
    const { fieldType, required, readonly } = fieldMeta;

    // 参照 §8: SpreadJS style → Univer TextStyle 映射

    // 必填字段 - 左侧红色标记
    if (required) {
      style.borderLeft = { style: 'medium', color: '#ff4d4f' };
    }

    // 只读字段 - 灰色背景 + 浅色文字
    if (readonly) {
      style.backgroundColor = '#f5f5f5';
      style.color = '#999';
    }

    // 文本类字段 - 左按
    if (fieldType === 'text' || fieldType === 'textarea' || fieldType === 'richtext') {
      style.horizontalAlignment = 0; // LEFT
    }

    // 数字/整数/日期/日期时间 - 右按
    if (fieldType === 'number' || fieldType === 'wholeNumber' || fieldType === 'date' || fieldType === 'datetime') {
      style.horizontalAlignment = 1; // RIGHT
    }

    // 选择类字段（下拉框/单选框）- 居中
    if (fieldType === 'select' || fieldType === 'radio') {
      style.horizontalAlignment = 2; // CENTER
    }

    // 日期类型 - 使用特定格式
    if (fieldType === 'date') {
      style.format = 'yyyy-MM-dd';
    }
    if (fieldType === 'datetime') {
      style.format = 'yyyy-MM-dd HH:mm:ss';
    }

    // 数字类型 - 保留两位小数
    if (fieldType === 'number') {
      style.format = '#,##0.##';
    }

    // 分组框 - 粗体 + 背景色
    if (fieldType === 'group') {
      style.fontWeight = 'bold';
      style.backgroundColor = '#fafafa';
      style.borderBottom = { style: 'thin', color: '#d9d9d9' };
    }

    return style;
  }, []);

  // ──────────────────────────────────────
  // 设置数据验证
  // 参照迁移文档 §6.1 数据验证迁移代码
  // ──────────────────────────────────────
  const setDataValidation = useCallback((sheet: any, row: number, col: number, rule: any) => {
    if (!rule) return;
    try {
      // 参照 §6.1: sheet.getDataValidations().add(range, dataValidation)
      const colChar = String.fromCharCode(65 + col);
      const rangeStr = `${colChar}${row + 1}:${colChar}${row + 1}`;

      if (sheet.getDataValidations) {
        sheet.getDataValidations().add(rangeStr, rule);
      } else {
        console.warn('当前 Univer 版本不支持 getDataValidations API');
      }
    } catch (e) {
      console.warn('设置数据验证失败:', e);
    }
  }, []);

  // ──────────────────────────────────────
  // 设置单元格字段元数据 + 样式 + 验证
  // 使用 Facade API: FWorksheet.getRange() 返回 FRange
  // 注意：FRange 没有 setNote 方法，字段元数据通过单独的 Map 存储
  // ──────────────────────────────────────
  const cellFieldMetaMap = useRef<Record<string, FieldMeta>>({});

  // ──────────────────────────────────────
  // onDetailMarkerOpen 的 ref 镜像：init effect 闭包只捕获首次渲染的 props，
  // 用 ref 始终指向最新回调，避免点击标记时调用到过期引用。
  // ──────────────────────────────────────
  const onDetailMarkerOpenRef = useRef<((idx: number) => void) | undefined>(onDetailMarkerOpen);
  onDetailMarkerOpenRef.current = onDetailMarkerOpen;
  // onCellDoubleClick 的 ref 镜像：双击标签页格 → 父组件打开独立子画布（避免回调过期引用）
  const onCellDoubleClickRef = useRef<((row: number, col: number, gridApi?: any) => void) | undefined>(onCellDoubleClick);
  onCellDoubleClickRef.current = onCellDoubleClick;
  // onDetailMarkerRemoved 的 ref 镜像：标记被删除时级联清理父组件 detailTables[idx]（防孤儿）
  const onDetailMarkerRemovedRef = useRef<((idx: number) => void) | undefined>(onDetailMarkerRemoved);
  onDetailMarkerRemovedRef.current = onDetailMarkerRemoved;

  // ──────────────────────────────────────
  // 「墓碑」集合：记录本会话中被显式移除的字段项（key = `${fieldId}_${cellType}`）。
  // 背景：lookupCellMeta / findMetaNear 的 tier-2 兜底会从「持久化 layoutData」回读 fieldMeta
  // 并写回内存 Map。删除字段后、新布局生效前，layoutData 仍是旧数据，
  // tier-2 会把刚删掉的字段「复活」并重新挂进 cellData → usedFieldKeys 不含释放 → 面板仍置灰、
  // 字段「删了又回来」。故凡显式移除的路径都要打墓碑，tier-2/tier-3 遇到墓碑一律跳过不复活。
  // 重新拖入该字段(handleFieldDrop)或重新加载布局(loadLayoutData)时清除墓碑。
  // ──────────────────────────────────────
  const removedFieldKeysRef = useRef<Set<string>>(new Set());
  // 最近一次「本组件自保存」产生的布局内容签名（剔除 detailTables 后的稳定序列化）。
  // 用于精确判断 layoutData 的回流变化是否来自自身保存：父组件 handleLayoutChange 会把数据
  // 包进 {...data, detailTables} 新对象（引用不等），纯引用比较（selfSavedLayoutsRef）会失效，
  // 导致每次自保存都触发整表重载 → 重载清单元格又触发保存 → 死循环（字段被反复清空/丢失/"多出"）。
  const selfSavedSigRef = useRef<string>('');
  // 备用签名（关键）：saveLayoutData 内部以 parentData 回调一次，但函数返回的是 result（sheets 格式），
  // 多数调用方拿到返回值后会再以 result 回调一次并覆盖 layoutData —— 两种形状完全不同。
  // 只记录 parentData 的签名会导致 incomingSig 永远不匹配 → 每次保存都触发整表重载
  // （表现：反复弹出「布局数据加载成功」；并因快照反复重建 Map，导致增删行/列后字段面板灰变黑、
  //   字段属性不生效）。故两种形状都要记录，命中任一即跳过重载。
  const selfSavedSigAltRef = useRef<string>('');
  // 已移除字段元数据的「暂存」：删除字段时把其元数据原样存下，供【撤销】把单元格值恢复后
  // 重新登记，使字段面板重新置灰（否则撤销只恢复了单元格文字、字段元数据丢失、面板不反应）。
  const removedFieldMetaRef = useRef<Record<string, FieldMeta>>({}); // key = `${fieldId}_${cellType}`
  const tombstoneKey = (meta: any) => `${String(meta?.fieldId ?? '')}_${meta?.cellType ?? ''}`;
  const isTombstoned = (meta: any) => {
    const k = tombstoneKey(meta);
    return k === '_' ? false : removedFieldKeysRef.current.has(k);
  };
  // 整套字段移除：label + field 两格都打墓碑
  const markFieldRemoved = (meta: any) => {
    const fid = meta?.fieldId;
    if (fid === undefined || fid === null || fid === '') return;
    removedFieldKeysRef.current.add(`${String(fid)}_label`);
    removedFieldKeysRef.current.add(`${String(fid)}_field`);
    // 明细表标记被删除 → 级联清理父组件 detailTables[idx]，避免孤儿明细表（数据关联失效）
    if (meta?.cellType === 'detailTableMarker' && meta?.detailTable != null) {
      const idx = Number(meta.detailTable);
      removedFieldKeysRef.current.add(`${String(fid)}_detailTableMarker`);
      onDetailMarkerRemovedRef.current?.(idx);
    }
  };
  // ──────────────────────────────────────
  // 单格移除：只移除【一格】的字段元数据，**保留同字段的其它格**（标签格）。
  // 与 removeFieldCompletely 的关键区别：
  //   removeFieldCompletely 按 fieldId/fieldName 移除**所有**同字段格 → 清空「字段格」会连带删掉
  //   它旁边的标签格；而「清空单元格」的语义应只影响被操作的那一格（标签是表格式样里的独立文本）。
  // 供「清空单元格 / 清除内容」各路径共用：右键菜单、快捷键 Delete、clear-content 命令、内容自愈。
  // ──────────────────────────────────────
  const removeSingleCellMeta = useCallback((key: string, meta: any) => {
    if (!meta) return false;
    const fid = meta?.fieldId;
    const cellType = meta?.cellType;
    // 暂存元数据（供撤销后按显示值原样恢复并重新登记）
    if (fid !== undefined && fid !== null && fid !== '') {
      removedFieldMetaRef.current[`${String(fid)}_${cellType}`] = meta as FieldMeta;
      // 只打「本格类型」的墓碑：不动 label 墓碑 → 刷新后标签仍能从持久化布局恢复
      removedFieldKeysRef.current.add(tombstoneKey(meta));
    }
    // 明细表标记被删除 → 级联清理父组件 detailTables[idx]（防孤儿明细表）
    if (cellType === 'detailTableMarker' && (meta as any)?.detailTable != null) {
      onDetailMarkerRemovedRef.current?.(Number((meta as any).detailTable));
    }
    delete cellFieldMetaMap.current[key];
    return true;
  }, []);
  // 整表移除全部字段：先给所有 meta 打墓碑，再清空 Map
  const removeAllFieldsFromMap = () => {
    Object.values(cellFieldMetaMap.current).forEach((m: any) => {
      if (!m) return;
      removedFieldKeysRef.current.add(tombstoneKey(m));
      // 整表清空（如 Ctrl+A + Delete）若含明细表标记，同样级联清理对应 detailTables[idx]
      if (m.cellType === 'detailTableMarker' && m.detailTable != null) {
        onDetailMarkerRemovedRef.current?.(Number(m.detailTable));
      }
    });
    cellFieldMetaMap.current = {};
    // 原生「清除全部」不会清这些自定义 Map，整表清空时必须一并清空
    formulaCfgMapRef.current = {};
    styleSourceRef.current = {};
    userStyledCellsRef.current.clear();
    // 整表移除后必须立即广播空集合，否则面板会停留在上一次的置灰状态
    // （调用方 auto-clear-content 分支在它之后只调了防抖的 scheduleAutoSave）
    notifyFieldsChanged();
  };

  /**
   * 清除某格的「非 Univer 自定义状态」：公式配置、样式来源、用户样式标记。
   * 原生「清除全部」只清 Univer 的 cellValue/cellStyle，不会动这些 Map；
   * 不清会在下次 saveLayoutData 时被重新写回布局，表现为「清除全部清不干净」。
   */
  const clearCustomCellState = useCallback((row: number, col: number) => {
    const key = `${row}_${col}`;
    // 统一护栏：字段格仍有值或公式时，说明并没有真的被清空，不能清公式配置
    // （setValue 写入字段显示值时会误触发 auto-clear-content，曾导致刚保存的（fx）被冲掉）
    try {
      const cd = sheetRef.current?._worksheet?.getCellMatrix?.()?.getValue?.(row, col);
      const hasValue = cd?.v !== null && cd?.v !== undefined && cd?.v !== '';
      if (cellFieldMetaMap.current[key] && (cd?.f || hasValue)) return;
    } catch { /* 读取失败时保持原清理行为 */ }
    const affected = (formulaCfgMapRef.current[key] || []).flatMap(formulaFieldNames);
    delete formulaCfgMapRef.current[key];
    delete styleSourceRef.current[key];
    userStyledCellsRef.current.delete(key);
    affected.forEach((name) => refreshFormulaTargetDisplayRef.current(name));
  }, []);

  // 按单元格显示值反查「被暂存的已移除字段元数据」（撤销恢复用）。
  // 撤销会把单元格值原样写回，但该值对应的字段元数据此前已被整字段移除，
  // 这里用显示值精确匹配暂存元数据，找到即说明是「删除→撤销」回灌，应重新登记。
  const findStashedMetaByValue = (value: string): FieldMeta | null => {
    const v = String(value ?? '').trim();
    if (!v) return null;
    for (const meta of Object.values(removedFieldMetaRef.current)) {
      if (meta && getCellDisplayValue(meta as FieldMeta) === v) return meta as FieldMeta;
    }
    return null;
  };
  // ──────────────────────────────────────
  // 向父组件实时上报「当前已放置的字段项」（${fieldId}_${cellType} 集合）。
  // 原因：面板置灰若只依赖 layoutData 推导，需走完「整表 saveLayoutData → onLayoutChange
  // → 父组件 setLayoutData → 重渲染」这条链路，任一环未触发（如实例已销毁、保存提前 return）
  // 就会表现为「清空后面板不刷新」。这里以内存 Map（字段放置的唯一事实源）直接广播，
  // 父组件据此立即刷新置灰状态。
  // ──────────────────────────────────────
  // 上次广播的签名：集合无变化时不重复派发。
  // 这样守护定时器就可以每轮安全地调用它做「最终一致性校正」，
  // 而不会因为每 800ms 产生一个新的 Set 引用把面板反复唤醒重渲染。
  const lastNotifiedSigRef = useRef<string>('__never__');
  // 汇总「当前已放置字段」的 key 集合（${fieldId}_${cellType}）。
  // 这是面板置灰的唯一事实源；同时暴露给父组件做轮询兜底，
  // 使面板不依赖事件链路也能与表格保持一致。
  const collectUsedFieldKeys = (): Set<string> => {
    const keys = new Set<string>();
    Object.values(cellFieldMetaMap.current).forEach((m: any) => {
      if (m && m.fieldId !== undefined && m.fieldId !== null && m.fieldId !== '') {
        keys.add(`${String(m.fieldId)}_${m.cellType}`);
      }
    });
    return keys;
  };

  // ── 全量校正「孤儿字段元数据」──
  // 逐条比对 Map 与单元格实际内容：Map 里有、但单元格已无值（被清空）的条目一律清除。
  // 必要性：saveLayoutData 遇到空值单元格会 continue，这些条目永远进不了 cellData 也
  // 不会被清理；而面板置灰以 Map 为准 → 表格里早已没有的字段仍显示灰、且无法重新拖入。
  // 这是「让所有被误置灰的字段一次性由灰变黑」的关键动作。
  const pruneOrphanFieldMeta = (sheet: any): number => {
    if (!sheet) return 0;
    const GRACE_MS = 2000; // 刚放置的字段：setValue 可能尚未生效，给宽限期避免误删
    // 第一遍：仅收集「单元格已为空」的条目（含宽限期过滤），避免无谓全表扫描影响保存性能
    const emptyEntries: Array<{ key: string; meta: any }> = [];
    Object.keys(cellFieldMetaMap.current).forEach((key) => {
      const m: any = cellFieldMetaMap.current[key];
      const [r, c] = key.split('_').map(Number);
      if (!Number.isFinite(r) || !Number.isFinite(c)) return;
      const ts = Number(m?.__timestamp ?? 0);
      if (ts && Date.now() - ts < GRACE_MS) return;
      let v: any = '';
      try { v = sheet.getRange(r, c).getValue(); } catch { return; }
      if (v === null || v === undefined || String(v) === '') {
        emptyEntries.push({ key, meta: m });
      }
    });
    if (emptyEntries.length === 0) return 0;

    // 有空格才建索引：占位符若仍在表里（被平移到新坐标），则「搬迁 meta」而非删除字段——
    // 这正是修复「新增/删除行列后 Excel 字段丢失、面板灰变黑」的关键：旧坐标空了不代表字段没了。
    const idx = buildFieldIndex(sheet, 400, 120);
    let removed = 0;
    emptyEntries.forEach(({ key, meta }) => {
      const name = String((meta as any).fieldName ?? '');
      let found: { r: number; c: number } | null = name ? idx[name] : null;
      if (!found && name) found = scanForFieldCell(sheet, name, 1500, 400); // 更大范围兜底
      const [r, c] = key.split('_').map(Number);
      if (found) {
        const nr = found.r;
        const nc = (meta as any).cellType === 'label' ? found.c - 1 : found.c;
        // 标签必须落在字段左侧一格（col>=0），否则无法搬迁，当作真正移除
        if ((meta as any).cellType === 'label' && found.c - 1 < 0) {
          removedFieldKeysRef.current.add(tombstoneKey(meta));
          delete cellFieldMetaMap.current[key];
          removed++;
          return;
        }
        const newKey = `${nr}_${nc}`;
        // 防覆盖：目标坐标已被其它字段的 meta 认领时保留原位（绝不覆盖 → 字段不再凭空丢失）
        if (newKey !== key && cellFieldMetaMap.current[newKey]) return;
        cellFieldMetaMap.current[newKey] = meta;
        if (newKey !== key) delete cellFieldMetaMap.current[key];
        return;
      }
      // 占位符确已消失 → 真正移除字段
      console.log(`[Prune] 清理孤儿字段元数据: ${key}（占位符确已消失）`);
      removedFieldKeysRef.current.add(tombstoneKey(meta));
      if (meta) removedFieldMetaRef.current[`${String((meta as any).fieldId)}_${(meta as any).cellType}`] = meta as any;
      delete cellFieldMetaMap.current[key];
      removed++;
    });
    return removed;
  };

  /**
   * 内容驱动的自愈：把 cellFieldMetaMap 重新按到「单元格实际内容」。
   * 不再依赖命令顺序/标志位去预测 Univer 内部平移（易错、易双重平移），
   * 而是直接扫描单元格，按 `${字段名}` 占位符找到每个字段真实所在坐标，把错位的 meta 搬回去。
   *  - 字段格：找到本字段内容 → 搬回（绝不覆盖别人）；找不到 → 当前格若是别的字段占位符则释放本 meta(陈旧孤儿)，
   *    当前格若是普通文本(被手动改)则还原（保留「字段禁止改文本」约定）。
   *  - 标签格：随其字段内容同位移（标签在字段左侧一格）搬回。
   * 返回是否发生过变更。调用方负责 notifyFieldsChanged / scheduleAutoSave。
   * 该函数用于「实时防篡改轮询」与「结构性操作后校正」，使错位/多出/覆盖在地图层面自愈，不再破坏内容。
   */
  const reconcileMetaWithContent = useCallback((sheet: any): boolean => {
    if (!sheet) return false;
    // 扫描范围用固定上限，不依赖 getMaxColumns/getMaxRows（它们可能返回偏小值，
    // 导致插入列的字段落在扫描范围外 → home 为空 → 误删 → Excel 字段丢失/面板灰变黑）。
    const P_ROWS = 400;
    const P_COLS = 120;
    const S_ROWS = 1500;
    const S_COLS = 400;

    // 1) 建立 字段名 -> 实际内容坐标 索引（首个出现为准）
    // ★ 用 readCellValueFast（直连矩阵，零 redi 解析）：原逐格 sheet.getRange(r,c).getValue() 在
    //   命令执行回调里既慢（最多 400×120）又易触发 redi 循环依赖污染注入器；本函数每次结构性
    //   操作与 setFieldAttr 都会调用，必须零 redi。
    const fieldContentIndex: Record<string, { r: number; c: number }> = {};
    const labelTextIndex: Record<string, { r: number; c: number }> = {};
    const cellMatrix = sheet?.getCellMatrix?.();
    const readCell = (rr: number, cc: number): any =>
      (cellMatrix && typeof cellMatrix.getValue === 'function')
        ? (cellMatrix.getValue(rr, cc)?.v ?? null)
        : readCellValueFast(sheet, rr, cc);
    for (let r = 0; r < P_ROWS; r++) {
      for (let c = 0; c < P_COLS; c++) {
        const v: any = readCell(r, c);
        if (v == null || v === '') continue;
        const fn = extractFieldNameFromDisplay(v);
        if (fn) { if (!fieldContentIndex[fn]) fieldContentIndex[fn] = { r, c }; continue; }
        // 非占位符的普通文本 → 标签文字索引（标签允许自由改文字，按实际文本定位标签格）
        const s = String(v);
        if (!labelTextIndex[s]) labelTextIndex[s] = { r, c };
      }
    }

    const getCur = (r: number, c: number): any => readCell(r, c);

    isRestoringRef.current = true; // 包裹内部 setValue，避免触发防篡改/变更处理器递归
    let changed = false;
    try {
      // ★ 两遍处理 + put() 防覆盖：field 先按占位符真实坐标认领，label 再落位。
      //   旧实现单遍 forEach 且 label 强制搬到 home.c-1：当「字段」与「字段名(标签)」被分开拖到
      //   不相邻位置（标签允许自由摆放），插入/删除行列后 label 的 home.c-1 可能正好是别的字段
      //   占位符的坐标 → newMap 同 key 后写覆盖前写 → 那个字段的 meta 凭空消失 → 面板灰变黑
      //   （Excel 内容还在）。put() 保证任何分支都不覆盖已认领坐标。
      const newMap: Record<string, any> = {};
      const claimed = new Set<string>();
      const put = (key: string, meta: any): boolean => {
        if (claimed.has(key)) return false;
        claimed.add(key);
        newMap[key] = meta;
        return true;
      };
      const entries = Object.entries(cellFieldMetaMap.current);

      // 第一遍：字段格（按占位符真实位置认领）
      entries.forEach(([key, meta]) => {
        if (!meta) { put(key, meta); return; }
        if ((meta as any).cellType !== 'field') return;
        const [rStr, cStr] = key.split('_');
        const r = Number(rStr), c = Number(cStr);
        const name = String((meta as any).fieldName ?? '');
        let home = fieldContentIndex[name];
        if (!home) {
          // 先在整个表更大范围内确认本字段占位符是否真的消失：
          // 插入/删除行列后内容被平移到新坐标、旧坐标变空，若直接判删会把字段从 Excel 清掉。
          const found = scanForFieldCell(sheet, name, S_ROWS, S_COLS);
          if (found) home = found;
        }
        if (home) {
          const homeKey = `${home.r}_${home.c}`;
          if (put(homeKey, meta) && homeKey !== key) changed = true;
          return;
        }
        const cur = getCur(r, c);
        const curName = extractFieldNameFromDisplay(cur);
        if (curName && curName !== name) {
          // 当前格是别的字段 → 本 meta 是陈旧孤儿，整字段释放（防 tier-2 复活）
          removeFieldCompletely((meta as any).fieldId, (meta as any).fieldName); changed = true; return;
        }
        // 当前格为空(被清空) → 视为删除；当前格为普通文本(被手动改) → 还原占位符
        if (cur === null || cur === undefined || String(cur) === '') {
          // ★ 只移除「字段格」这一格，**保留同字段的标签格**：
          //   「清空单元格」只应影响被操作的那一格；标签是表格式样里的独立文本，
          //   不应因清空字段格而被连带删除（否则右侧标签凭空消失）。
          removeSingleCellMeta(key, meta); changed = true; return;
        }
        try { sheet.getRange(r, c).setValue(getCellDisplayValue(meta)); } catch { /* 忽略 */ }
        changed = true; put(key, meta); return;
      });

      // 第二遍：标签格（按标签文字实际位置落位，不再强假设「字段左侧一格」）
      entries.forEach(([key, meta]) => {
        if (!meta || (meta as any).cellType !== 'label') return;
        const [rStr, cStr] = key.split('_');
        const r = Number(rStr), c = Number(cStr);
        const name = String((meta as any).fieldName ?? '');
        const label = String((meta as any).fieldLabel ?? '');
        // ① 本格仍是本标签文字 → 位置正确（支持标签与字段不相邻的自由摆放）
        const cur = getCur(r, c);
        if (label && cur != null && String(cur) === label) { put(key, meta); return; }
        // ② 按标签文字在全表定位（插入/删除行列后文字随内容平移到新坐标）
        if (label && labelTextIndex[label]) {
          const spot = labelTextIndex[label];
          if (put(`${spot.r}_${spot.c}`, meta)) { changed = true; return; }
        }
        // ① ② 都未命中：本格已不是本标签文字。区分三种情况：
        //   (a) 本格被清空 → 用户删除了标签 → 整字段移除（面板由灰变黑、可重拖）；
        //   (b) 本格被改成别的文字 → 视为「重命名标签」→ 同步 fieldLabel 并保留在本格
        //       （set-range-values 处理器对标签编辑是 return 忽略的，这里补上同步，避免改名被当删除）；
        //   (c) 本格变成了别的字段占位符 → 本 meta 是陈旧孤儿 → 整字段移除。
        //   注意：结构性平移后文字仍在表中 → ② 已命中搬回，不会走到这里；只有文字确实被抹除/改写才走下面。
        if (cur === null || cur === undefined || String(cur) === '') {
          removeFieldCompletely((meta as any).fieldId, (meta as any).fieldName); changed = true; return;
        }
        const curName = extractFieldNameFromDisplay(cur);
        if (curName) {
          removeFieldCompletely((meta as any).fieldId, (meta as any).fieldName); changed = true; return;
        }
        (meta as any).fieldLabel = String(cur);
        if (put(key, meta)) changed = true;
      });

      // 第三遍：明细表标记按显示文本（fieldLabel）随内容对位。
      // 否则插入/删除行列后，标记值被 Univer 平移到新坐标、元数据却仍停旧坐标
      // （reconcile 路径下结构性命令不带 range，无法做坐标算术平移）→ 点不开明细表。
      entries.forEach(([key, meta]) => {
        if (!meta) { put(key, meta); return; }
        const t = (meta as any).cellType;
        if (t === 'field' || t === 'label') return;
        if (t === 'detailTableMarker') {
          const label = String((meta as any).fieldLabel ?? '');
          if (label && labelTextIndex[label]) {
            const spot = labelTextIndex[label];
            if (put(`${spot.r}_${spot.c}`, meta)) { changed = true; return; }
          }
          // 显示文本已改（非预期）等无法对位时，原样保留，交由 saveLayoutData 安全网兜底
          put(key, meta);
          return;
        }
        put(key, meta);
      });
      if (changed) cellFieldMetaMap.current = newMap;
    } finally {
      setTimeout(() => { isRestoringRef.current = false; }, 0);
    }
    return changed;
  // 注：removeFieldCompletely 定义在文件更靠后，此处不列入 deps 以免定义期 TDZ；
  // 其引用仅在调用时求值（彼时已赋值），函数体闭包捕获同一词法绑定，行为正确。
  }, [markFieldRemoved, getCellDisplayValue, removeSingleCellMeta]);

  const notifyFieldsChanged = (force = false) => {
    try {
      const keys = collectUsedFieldKeys();
      const sig = Array.from(keys).sort().join('|');
      if (!force && lastNotifiedSigRef.current === sig) return;
      lastNotifiedSigRef.current = sig;
      console.log('[FieldsChanged] 广播已放置字段 =', Array.from(keys));
      window.dispatchEvent(new CustomEvent('univer-fields-changed', { detail: { keys } }));
    } catch { /* 上报失败不影响主流程 */ }
  };

  /**
   * 解析某坐标对应的字段 ID —— 字段属性按 fieldId 关联（参照 既有规范：属性按字段ID存储，非按坐标）。
   * 优先取本格；若本格无元数据（如右键/选中落在「标签格」，而元数据挂在「字段输入格」），
   * 则回退到相邻格（上/下/左/右），覆盖「标签在字段左侧」的常规布局，确保总能定位到字段。
   */
  /**
   * 从多来源解析单元格字段元数据（含相邻回退）：
   *   1) 内存 cellFieldMetaMap（当前会话最实时）
   *   2) 持久化 layoutDataRef（刷新后 Map 可能因时序被清空，但布局已加载、含 fieldMeta）
   * 命中 layoutData 时同步回写 Map，避免后续操作再次查不到。
   * 这是「刷新后右键只读/可编辑/必填切不了」「属性高亮失效」的根治：
   * setFieldAttr / resolveCellFieldId 不再单点依赖易失的 Map。
   */
  /**
   * 第三层兜底：从表格实际内容反解字段元数据。
   * 当内存 Map 与持久化布局都为空（元数据丢失/未落库），但只要字段仍画在表上
   * （字段格含 `${fieldName}` 占位符），即可扫描整表重建该字段的元数据（字段格 + 相邻标签格），
   * 回写 Map，使「只读/可编辑/必填」切换仍能生效。属自愈机制：切换后保存即把元数据重新落库。
   */
  const rebuildFieldMetaFromSheet = (fieldName: string, sheet: any, hitRow: number, hitCol: number): { key: string; meta: any } | null => {
    // 优先用持久化布局里该 fieldName 的真实元数据（含正确 fieldId/fieldType/校验规则）
    let baseMeta: any = null;
    try {
      const sd = layoutDataRef.current ? resolveSheetData(layoutDataRef.current) : null;
      const cd = sd?.cellData;
      if (cd) {
        for (const rd of Object.values(cd) as any[]) {
          for (const cell of Object.values(rd || {}) as any[]) {
            const fm = (cell as any)?.fieldMeta;
            if (fm?.fieldName === fieldName) { baseMeta = fm; break; }
          }
          if (baseMeta) break;
        }
      }
    } catch { /* ignore */ }

    const maxRows = 500;
    const maxCols = 150;
    let hitKey: string | null = null;
    const found: Array<[string, any]> = [];

    for (let r = 0; r < maxRows; r++) {
      for (let c = 0; c < maxCols; c++) {
        let v = '';
        try { v = String(sheet.getRange(r, c).getValue() ?? ''); } catch { continue; }
        if (!v.includes('${' + fieldName + '}')) continue;
        const cellKey = `${r}_${c}`;
        let fieldAttr = 2;
        if (v.includes('🔒')) fieldAttr = 1; else if (v.includes('⚠️')) fieldAttr = 3;
        const meta: any = {
          ...(baseMeta || {}),
          fieldId: baseMeta?.fieldId ?? fieldName,
          fieldName,
          cellType: 'field',
          fieldAttr,
          readonly: fieldAttr === 1,
          required: fieldAttr === 3,
        };
        cellFieldMetaMap.current[cellKey] = meta;
        found.push([cellKey, meta]);
        if (r === hitRow && c === hitCol) hitKey = cellKey;
        // 相邻标签格（左一格）：无占位符的纯文本即视为该字段标签
        if (c - 1 >= 0) {
          const lk = `${r}_${c - 1}`;
          if (!cellFieldMetaMap.current[lk]) {
            let lv = '';
            try { lv = String(sheet.getRange(r, c - 1).getValue() ?? ''); } catch { lv = ''; }
            if (lv && !lv.includes('${')) {
              cellFieldMetaMap.current[lk] = {
                ...(baseMeta || {}),
                fieldId: baseMeta?.fieldId ?? fieldName,
                fieldName,
                cellType: 'label',
                fieldLabel: lv,
                fieldAttr,
                readonly: fieldAttr === 1,
                required: fieldAttr === 3,
              };
            }
          }
        }
      }
    }

    if (!found.length) return null;
    const finalKey = hitKey ?? found[0][0];
    return { key: finalKey, meta: cellFieldMetaMap.current[finalKey] };
  };

  const lookupCellMeta = (row: number, col: number): { key: string; meta: any } | null => {
    // 候选窗口：本格 + 相邻(±1) + 扩展(±3列/±1行)。
    // 右击常落在字段右缘外侧（实测偏移 2 列：字段在 (1,1)、命中 (1,3)），
    // 仅查相邻 4 格够不到，必须扩大窗口并按距离优先取最近字段。
    const R = 1, C = 3;
    const candidates: Array<[number, number]> = [];
    for (let dr = -R; dr <= R; dr++) {
      for (let dc = -C; dc <= C; dc++) {
        const r = row + dr, c = col + dc;
        if (r >= 0 && c >= 0) candidates.push([r, c]);
      }
    }
    candidates.sort(
      (a, b) =>
        Math.abs(a[0] - row) + Math.abs(a[1] - col) - (Math.abs(b[0] - row) + Math.abs(b[1] - col)),
    );

    // 1) 内存 Map（当前会话最实时）
    for (const [r, c] of candidates) {
      const m = cellFieldMetaMap.current[`${r}_${c}`];
      if (m?.fieldId) return { key: `${r}_${c}`, meta: m };
    }

    // 2) 持久化布局兜底（刷新后 Map 可能为空，但 layoutData 已加载、含 fieldMeta）
    const data = layoutDataRef.current;
    const sheetData = data ? resolveSheetData(data) : null;
    const cellData = sheetData?.cellData;
    if (cellData) {
      for (const [r, c] of candidates) {
        const cell = cellData[r]?.[c] || cellData[String(r)]?.[String(c)];
        const fm = cell?.fieldMeta;
        // 跳过已被显式移除的字段：否则会把刚删掉的字段从旧 layoutData 复活并写回 Map
        if (fm?.fieldId && !isTombstoned(fm)) {
          const key = `${r}_${c}`;
          cellFieldMetaMap.current[key] = fm; // 同步回 Map
          return { key, meta: fm };
        }
      }
    }

    // 3) 单元格实际内容兜底：只要字段仍画在表上（字段格含 ${fieldName} 占位符），
    //    扫描整表重建该字段元数据（字段格 + 相邻标签格）并写回 Map，确保属性切换必能生效。
    // 用缓存的活动表，避免命令执行回调（resolveCellFieldId/findMetaNear 链路）里再调 getActiveSheet() 触发 redi 循环依赖
    const sheet3 = sheetRef.current;
    if (sheet3) {
      let targetName: string | null = null;
      for (const [r, c] of candidates) {
        try {
          const v = String(sheet3.getRange(r, c).getValue() ?? '');
          const mm = v.match(/\$\{([^}]+)\}/);
          if (mm) { targetName = mm[1]; break; }
        } catch { /* ignore */ }
      }
      if (targetName) {
        const rebuilt = rebuildFieldMetaFromSheet(targetName, sheet3, row, col);
        // 同样尊重墓碑：已移除字段即便占位符仍可见也不反解重建
        if (rebuilt && !isTombstoned(rebuilt.meta)) return rebuilt;
      }
    }
    return null;
  };

  const resolveCellFieldId = (row: number, col: number): string | null => {
    const r = lookupCellMeta(row, col);
    return r ? String(r.meta.fieldId) : null;
  };

  /**
   * ★ 精确命中：只查【该格自身】的字段元数据，**不做邻近吸附**。
   *
   * 与 lookupCellMeta / findMetaNear 的区别（这正是「右键清空单元格不生效」的根因）：
   *   lookupCellMeta / findMetaNear 的候选窗口是 ±1 行 / ±3 列，按距离取**第一个有 meta 的格**。
   *   于是右键一个**普通单元格**（无 fieldMeta）时，会被吸附到**相邻的字段格**并把那个字段整块移除，
   *   而用户右键的那一格纹丝不动 → 表现为「清空单元格不生效」，并且顺带误删了旁边的字段。
   *
   * 语义上「清空单元格」= 清空我右键的那一格：
   *   · 本格是字段格/标签格 → 清该字段（既有整字段移除语义保留）；
   *   · 本格是普通格 → 只清本格，绝不越界到邻格。
   * 刷新后内存 Map 可能为空，故补一层持久化布局兜底（仍只查本格）。
   */
  const lookupExactCellMeta = (row: number, col: number): FieldMeta | null => {
    const key = `${row}_${col}`;
    const m = cellFieldMetaMap.current[key];
    if (m?.fieldId) return m as FieldMeta;
    // 持久化布局兜底（刷新后 Map 可能为空，但 layoutData 已加载、含 fieldMeta）
    const sd = layoutDataRef.current ? resolveSheetData(layoutDataRef.current) : null;
    const cd = sd?.cellData;
    if (cd) {
      const cell = cd[row]?.[col] || cd[String(row)]?.[String(col)];
      const fm = (cell as any)?.fieldMeta;
      // 跳过已显式移除的字段，避免从旧 layoutData 复活（与 lookupCellMeta 一致）
      if (fm?.fieldId && !isTombstoned(fm)) {
        cellFieldMetaMap.current[key] = fm; // 同步回 Map
        return fm as FieldMeta;
      }
    }
    return null;
  };

  /** 解析某坐标对应的字段元数据（含相邻回退 + 布局兜底），供右键菜单高亮当前属性用 */
  const resolveCellMeta = (row: number, col: number): FieldMeta | null => {
    const r = lookupCellMeta(row, col);
    if (!r) return null;
    const direct = cellFieldMetaMap.current[`${row}_${col}`];
    if (direct?.fieldId) return direct as FieldMeta;
    return (Object.values(cellFieldMetaMap.current).find(
      (m: any) => String(m?.fieldId) === String(r.meta.fieldId)
    ) as FieldMeta) || (r.meta as FieldMeta) || null;
  };

  // 标记是否正在放置字段（避免放置后立即触发重新加载）
  const isPlacingFieldRef = useRef(false);
  // 标记是否正在回滚被篡改的字段单元格（避免回滚操作再次触发变更事件导致递归）
  const isRestoringRef = useRef(false);
  // 标记是否正在加载布局（程序自身批量写入单元格，不应触发保护回滚与自动保存）
  const isLoadingRef = useRef(false);
  // 标记是否正在执行「结构性行/列插入或删除」：期间让守护定时器与单元格变更处理器跳过，
  // 避免把 Univer 平移内容造成的"合法位移"当成手动改格而自动还原（否则抵消平移 → 字段错位/多出）。
  const isStructuralRef = useRef(false);

  // 右键命中格子缓存：右键那一刻锁定光标所在格。
  // 右键菜单统一使用 Univer 原生菜单（改过的 src/univer-lib 产物里注册了
  // 只读/可编辑/必填/字段属性/清空 等菜单项，点击派发 univer-field-attr-change 等事件），
  // 这些事件回调若改读 selection.getCurrentCell() 会拿到右键前的旧选区，
  // 导致坐标错位、查不到字段元数据，所以这里统一复用右键那一刻锁定的命中格。
  const rightClickCellRef = useRef<{ row: number; col: number } | null>(null);

  // 右键那一刻的鼠标位置（client 坐标）。菜单项回调里鼠标已移到菜单上，
  // 所以必须缓存右键瞬间的位置，供「按像素矩形吸附到字段格」兜底使用。
  const rightClickPosRef = useRef<{ x: number; y: number } | null>(null);

  // 实时鼠标位置缓存：作为右键命中格缺失时的兜底，用与「字段落点」相同的坐标解析反算格子。
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);

  // 保持最新的 onLayoutChange（供 setFieldAttr 持久化，避免闭包捕获旧值）
  const onLayoutChangeRef = useRef(onLayoutChange);
  onLayoutChangeRef.current = onLayoutChange;

  // 最近一次选区的激活单元格（复制/剪切/粘贴时定位源/目标格用）
  const lastSelectionCellRef = useRef<{ row: number; col: number } | null>(null);
  // 复制/剪切时暂存的字段元数据（含源格坐标），粘贴时据此跟随或去重
  /**
   * 剪贴板字段元数据快照（复制/剪切 → 粘贴之间暂存）。
   *
   * ⚠️ 必须是**整个选区**而不只是主单元格：批量剪切粘贴时，Univer 原生只搬「值」，
   *    字段元数据（fieldMeta：只读/可编辑/必填/类型/选项…）全靠这里按选区整体平移。
   *    早期只存主单元格，导致批量操作时仅首格属性保留、其余格属性全部丢失。
   */
  const clipboardFieldMetaRef = useRef<{
    /** 源选区范围（含首格，用于计算粘贴偏移） */
    range: { startRow: number; endRow: number; startColumn: number; endColumn: number };
    /** 源选区内所有「带元数据」的单元格（不含普通文本/空白格） */
    cells: { row: number; col: number; meta: any }[];
    /** 源选区内的公式配置 / 样式标记（剪切时跟随目标一起搬移） */
    customCells: {
      row: number; col: number;
      list?: FormulaConfig[]; style?: any; styled?: boolean;
    }[];
    /** 本次剪贴板操作的类型：'CUT'=剪切（允许粘贴并搬移元数据）/ 其它=复制（禁止粘贴） */
    copyType: string;
  } | null>(null);
  // FUniver 外观实例（通过 injector 取得 ISheetClipboardService 后注册剪贴板钩子）
  const fUniverRef = useRef<any>(null);
  // ISheetClipboardService 实例：剪贴板钩子必须经它 addClipboardHook 注册
  // （FUniver facade 并没有 onBeforePaste/onCopy 这些方法，见剪贴板 effect 内的说明）
  const clipboardServiceRef = useRef<any>(null);

  // 保持最新的 layoutData：Univer 初始化等「只跑一次」的闭包里若直接读 layoutData，
  // 会捕获到初始的空对象 {}，导致用空数据加载布局（见下方 hasLayoutContent 说明）。
  const layoutDataRef = useRef(layoutData);
  layoutDataRef.current = layoutData;

  // 本组件「自己保存」产生的 layoutData 对象集合。
  // 用途：让「监听 layoutData 变化 → loadLayoutData」的 effect 跳过自身保存引发的回流重载。
  // 不跳过的后果：删除字段后 saveLayoutData → onLayoutChange → 父组件 setLayoutData
  // → 触发该 effect → loadLayoutData 用快照重建 Map 并清空墓碑 → 刚删的字段「复活」
  // → 守护定时器又发现它 → removeFieldCompletely → 再次保存 → 无限循环（面板永远不变黑）。
  const selfSavedLayoutsRef = useRef<Set<any>>(new Set());

  /**
   * 判断布局数据是否含实际内容，用于区分两种「空」：
   *   - 尚未加载的初始 {}（无 sheets / cellData / dataTable）→ 不能加载
   *   - 用户清空后保存的空布局（有 sheets 或 cellData 键，值为 {}）→ 需要加载以清空表格
   * ⚠️ 必须用空布局调用 loadLayoutData 才是清空，用「未加载」的 {} 调用则是误清空。
   */
  const hasLayoutContent = (data: any): boolean =>
    !!data && !!(data.sheets || data.cellData || data.data?.dataTable);

  /**
   * 从布局数据中解析目标工作表数据（兼容两种形状 + sheet 名大小写差异）：
   *   1) { sheets: { sheet1: { cellData } } } —— saveLayoutData 返回的 result
   *   2) { cellData, ... }                    —— saveLayoutData 内部回调的 parentData
   */
  const resolveSheetData = (data: any): any | null => {
    if (!data) return null;
    if (data.sheets) {
      const keys = Object.keys(data.sheets);
      return (
        data.sheets[sheetName] ||
        data.sheets[sheetName.toLowerCase()] ||
        (data.sheetOrder?.length ? data.sheets[data.sheetOrder[0]] : undefined) ||
        (keys.length ? data.sheets[keys[0]] : undefined) ||
        null
      );
    }
    return data;
  };

  /**
   * 收集布局数据中已放置的字段标识，用于唯一性校验兜底：
   * 刷新页面后内存 Map 依赖 loadLayoutData 重建，若加载时序异常导致 Map 为空，
   * 仅靠内存判断会让同一字段被重复拖入。
   *
   * 同时按 fieldId 与 fieldName 收集两套 key（格式均为 `${标识}_${cellType}`）：
   * fieldName 是数据绑定的真实身份（占位符为 `${fieldName}`），
   * 当 id 缺失、或拖入时与保存时取的 id 字段不一致时，用 fieldName 仍能正确识别同一字段。
   */
  const collectPlacedFields = (data: any): { byId: Set<string>; byName: Set<string> } => {
    const byId = new Set<string>();
    const byName = new Set<string>();
    if (!data) return { byId, byName };
    const scan = (cellData: any) => {
      Object.values(cellData || {}).forEach((rowData: any) => {
        Object.values(rowData || {}).forEach((cell: any) => {
          const meta = (cell as any)?.fieldMeta;
          if (!meta) return;
          if (meta.fieldId) byId.add(`${String(meta.fieldId)}_${meta.cellType}`);
          if (meta.fieldName) byName.add(`${String(meta.fieldName)}_${meta.cellType}`);
        });
      });
    };
    if (data.sheets) {
      Object.values(data.sheets).forEach((s: any) => scan((s as any)?.cellData));
    } else {
      scan(data.cellData);
    }
    return { byId, byName };
  };

  const setCellField = useCallback((
    workbook: any,  // FWorkbook (Facade)
    sheet: any,    // FWorksheet (Facade)
    row: number,
    col: number,
    fieldMeta: FieldMeta,
  ) => {
    try {
      // Facade API: FWorksheet.getRange(row, col) 返回 FRange
      const range = sheet.getRange(row, col);

      // 1. 设置显示值（字段标签 + 字段名，带图标）
      // 根据字段类型添加图标前缀（参考 既有规范 excel 设计器）
      // 区分标签与字段：
      // - 标签(cellType=label)：写入标签文字，作为静态说明文本
      // - 字段(cellType=field)：写入 ${字段名} 占位符，标记数据绑定
      // 用本实例 formulaCfgMapRef 判定（fx），避免多画布激活栈指向别的实例
      const displayValue = getCellDisplayValue(fieldMeta, formulaCfgMapRef.current, inheritFormulaTargets);
      range.setValue(displayValue);

      // 2. 存储字段元数据到内存 Map（FRange 没有 setNote 方法）
      const cellKey = `${row}_${col}`;
      const metaWithVersion = {
        ...fieldMeta,
        __version: '1.0' as const,
        __timestamp: Date.now(),
      };
      cellFieldMetaMap.current[cellKey] = metaWithVersion as any;
      // 重新放置该字段 → 只清除「当前这一格」的墓碑（label/field 各自独立，
      // 避免只拖回标签时把字段格也解禁，导致旧布局里的占位符被 tier-2 复活）
      removedFieldKeysRef.current.delete(`${String((fieldMeta as any).fieldId)}_${(fieldMeta as any).cellType}`);

      // 3. 字段占位符的视觉样式按 fieldAttr 区分（统一交由 applyFieldAttrStyle 处理，与 setFieldAttr 一致）
      //    标签保持默认样式（它是说明文字，applyFieldAttrStyle 内部对非 field 格直接跳过）
      //    注意：loadLayoutData 重载时也会走到这里，必须按 fieldAttr 上色，否则"切不回去"。
      if (fieldMeta.cellType === 'field') {
        try {
          applyFieldAttrStyle(range, fieldMeta);
        } catch (styleErr) {
          console.warn('设置字段单元格样式失败:', styleErr);
        }
      }

      // 明细表标记格：蓝底白字加粗 + 居中，视觉上区别于普通字段（点击打开该明细表的独立画布）
      if (fieldMeta.cellType === 'detailTableMarker') {
        try {
          applyCellStyle(range, {
            bl: 1,
            bg: { rgb: '#0958d9' },
            cl: { rgb: '#ffffff' },
            ht: 'center',
            vt: 'middle',
          });
        } catch (styleErr) {
          console.warn('设置明细表标记格样式失败:', styleErr);
        }
      }

      // 4. 设置数据验证规则（临时禁用，等待确认正确 API）
      // TODO: 确认 Univer 数据验证的正确 API
      // const rule = buildValidationRule(fieldMeta);
      // if (rule) {
      //   setDataValidation(sheet, row, col, rule);
      // }

      return true;
    } catch (e) {
      console.error('设置单元格字段失败:', e);
      return false;
    }
  }, [buildCellStyle, buildValidationRule, setDataValidation]);

  /** 公式目标字段变化后，按 fieldName 刷新所有同名字段格的（fx）显示 */
  const refreshFormulaTargetDisplay = useCallback((fieldName?: string) => {
    const name = normalizeFormulaFieldName(fieldName);
    if (!name) return;
    const sheet = sheetRef.current;
    const wb = workbookRef.current;
    if (!sheet || !wb) return;
    Object.entries(cellFieldMetaMap.current).forEach(([key, meta]: [string, any]) => {
      if (meta?.cellType !== 'field' || normalizeFormulaFieldName(meta.fieldName) !== name) return;
      const [r, c] = key.split('_').map(Number);
      if (!Number.isFinite(r) || !Number.isFinite(c)) return;
      try { setCellField(wb, sheet, r, c, meta as FieldMeta); } catch { /* 单格失败不影响其它格 */ }
    });
  }, [setCellField]);
  refreshFormulaTargetDisplayRef.current = refreshFormulaTargetDisplay;

  /**
   * 结构性变更时把「公式配置 / 样式来源 / 用户样式标记」从旧坐标搬到新坐标。
   * 公式表达式里的 A1 引用按 shift 同步平移，${字段} 占位符不受影响。
   */
  const moveCustomCellState = useCallback((
    fromKey: string,
    toKey: string,
    shift: Parameters<typeof shiftFormulaRefs>[1] = {},
  ) => {
    const list = formulaCfgMapRef.current[fromKey];
    if (list) {
      formulaCfgMapRef.current[toKey] = list.map((c) => ({ ...c, expr: shiftFormulaRefs(c.expr, shift) }));
      delete formulaCfgMapRef.current[fromKey];
    }
    const style = styleSourceRef.current[fromKey];
    if (style) {
      styleSourceRef.current[toKey] = style;
      delete styleSourceRef.current[fromKey];
    }
    if (userStyledCellsRef.current.has(fromKey)) {
      userStyledCellsRef.current.add(toKey);
      userStyledCellsRef.current.delete(fromKey);
    }
  }, []);

  // ──────────────────────────────────────
  // 获取单元格字段元数据（从内存 Map 读取）
  // ──────────────────────────────────────
  const getCellFieldMeta = useCallback((row: number, col: number): FieldMeta | null => {
    const cellKey = `${row}_${col}`;
    const meta = cellFieldMetaMap.current[cellKey];
    return meta || null;
  }, []);

  // ──────────────────────────────────────
  // 加载布局数据（支持双格式解析）
  // 使用 Facade API (FWorkbook/FWorksheet/FRange)
  // 参照迁移文档 §9.1 - Univer JSON 格式 + §9.2 - SpreadJS 兼容格式
  // ──────────────────────────────────────
  const loadLayoutData = useCallback((data: any, layoutTypeArg?: number | string) => {
    if (!workbook) return;

    // 标记正在加载：期间的批量写入是程序自身行为，不应触发保护回滚与自动保存
    isLoadingRef.current = true;
    // 模板类型覆盖只读（参照 既有规范 resumeSheetData:808：显示/监控/打印布局统一置灰只读）
    // layoutType 取值：1=新建 2=编辑（可编辑模板）；0=显示 3=监控 4=打印（只读模板）
    const lt = layoutTypeArg ?? data?.layoutType ?? layoutType;
    const isReadOnlyTemplate = !!readOnly || [0, 3, 4].includes(Number(lt));
    try {
      // 关键修复：加载新数据前先清空旧的元数据，避免删除的单元格数据残留
      console.log('[LoadLayout] 清空旧的单元格元数据');
      cellFieldMetaMap.current = {};
      formulaCfgMapRef.current = {};
      // 加载的是权威布局（DB/父组件），此前「已移除」的墓碑不再适用，需清空，
      // 否则新布局里的字段会因墓碑被 tier-2/3 忽略而显示异常。
      removedFieldKeysRef.current.clear();
      // 同样清空「已移除元数据暂存」，避免撤销恢复逻辑误把旧字段重新登记到新布局
      removedFieldMetaRef.current = {};

      // workbook 是 FWorkbook (Facade)
      const fWorkbook: any = workbook;
      const sheet = sheetRef.current; // 用缓存的活动表，避免命令执行中 getActiveSheet() 触发 redi 循环依赖

      // 关键修复：清空表格中所有单元格的内容
      // 同样动态取行列数，避免硬编码越界（Range is out of bounds）
      console.log('[LoadLayout] 清空表格所有单元格内容');
      const clearMaxRows = typeof sheet.getMaxRows === 'function' ? Math.min(sheet.getMaxRows(), 200) : 50;
      const clearMaxCols = typeof sheet.getMaxColumns === 'function' ? Math.min(sheet.getMaxColumns(), 50) : 26;
      // 一次性整域清空：只派发 1 条命令（后两参为「行数/列数」，非结束行列）。
      // 原实现逐格 getRange + setValue('') → 2600 条命令，且全部进撤销栈，并触发 2600 次
      // onCommandExecuted（每次再跑一次全表扫描）→ 这是「加载非常卡」的主要放大器。
      try {
        sheet.getRange(0, 0, clearMaxRows, clearMaxCols).clearContent();
      } catch (e) {
        console.warn('[LoadLayout] 整域清空失败，回退逐格清空:', e);
        // 逐格清空必须「失败不中断」：这里的异常若继续抛出，会直接跳出 loadLayoutData，
        // 后面的「还原单元格」不再执行 → cellFieldMetaMap 已被清空且不会重建
        // → 字段元数据全丢（表现：保存出去的布局没有 fieldMeta，重新打开字段全没了）。
        for (let row = 0; row < clearMaxRows; row++) {
          for (let col = 0; col < clearMaxCols; col++) {
            try {
              sheet.getRange(row, col).setValue('');
            } catch {
              /* 忽略单格失败：不能影响后续的单元格还原 */
            }
          }
        }
      }

      // 解析 cellData（支持 Univer 格式 cellData: { row: { col: { v, s, fieldMeta } } }）
      const cellData: Record<string, Record<string, CellDataItem>> = data.cellData || {};
      let cellCount = 0;

      Object.entries(cellData).forEach(([rowKey, rowData]) => {
        const row = parseInt(rowKey, 10);
        if (isNaN(row)) return;
        Object.entries(rowData || {}).forEach(([colKey, cell]) => {
          const col = parseInt(colKey, 10);
          if (isNaN(col)) return;
          cellCount++;

          const cellKey = `${row}_${col}`;
          // Facade API: FWorksheet.getRange(row, col) 返回 FRange
          let range: any = null;
          try { range = sheet.getRange(row, col); } catch { /* 越界忽略 */ }

          // 解析字段元数据
          const loadedMeta: any = (cell as any).fieldMeta ? { ...(cell as any).fieldMeta } : null;
          const isFieldCell = loadedMeta?.cellType === 'field';

          // 恢复公式表达式：优先用 f（Univer 公式），无 f 时兼容以 = 开头的显示值
          const loadedFormula: string | undefined = (cell as any).f
            || (typeof (cell as any).v === 'string' && (cell as any).v.startsWith('=') ? (cell as any).v : undefined);

          // 恢复公式配置（名称 / 目标字段 / 触发动作 / 金额大写）：
          // 一格多公式 → 列表形态（formulaCfgs 优先，兼容旧单条 formulaCfg）
          const loadedCfgs = getFormulaConfigs(cell);
          // 历史脏数据：标签格上残留的公式配置直接忽略，按普通标签格恢复
          if (loadedCfgs.length && loadedMeta?.cellType !== 'label') {
            const list = loadedCfgs.map((c) => ({ ...c }));
            // 主条（index 0）的表达式以 cell.f 为准（Univer 公式源）
            if (loadedFormula) list[0].expr = loadedFormula;
            else if (!list[0].expr) list[0].expr = '';
            // 历史布局没有 sourceField：字段格上挂公式时补上，保证本格也显示（fx）
            // 同时把旧版纯字段名 refs 迁移为 main::field，避免与明细表同名字段混淆
            for (let i = 0; i < list.length; i++) {
              if (loadedMeta?.cellType === 'field' && loadedMeta.fieldName) {
                if (!(list[i] as any).sourceField) (list[i] as any).sourceField = loadedMeta.fieldName;
                list[i] = normalizeFormulaConfigDests(list[i], loadedMeta.fieldName);
              } else {
                list[i] = normalizeFormulaConfigDests(list[i]);
              }
            }
            formulaCfgMapRef.current[cellKey] = list;
            if (loadedMeta) {
              // 字段格上挂公式：必须同时恢复 fieldMeta，并显示 ${字段}（fx），
              // 不能直接覆盖成 ƒx 公式（否则刷新后字段绑定丢失）。
              if (isReadOnlyTemplate) loadedMeta.fieldAttr = 1;
              cellFieldMetaMap.current[cellKey] = loadedMeta;
              setCellField(workbook, sheet, row, col, loadedMeta as FieldMeta);
            } else {
              // 纯公式格设计态只显示标记，不把字段表达式交给 Univer 求值
              try {
                (range || sheet.getRange(row, col)).setValue(FORMULA_DISPLAY_MARKER);
              } catch (e) {
                console.warn('[LoadLayout] 公式标记还原失败:', row, col, e);
              }
            }
          } else if (loadedMeta) {
            // 只读模板（显示/监控/打印）→ 强制 fieldAttr=1，对应 既有规范 resumeSheetData:808 + getCellFieldImage:3745
            if (isReadOnlyTemplate) {
              loadedMeta.fieldAttr = 1;
            }
            cellFieldMetaMap.current[cellKey] = loadedMeta;
            // 设置单元格值（按覆盖后的属性上色，确保 loadLayoutData 重载时样式一致，避免"切不回去"）
            setCellField(workbook, sheet, row, col, loadedMeta as FieldMeta);
          } else if (loadedFormula) {
            // 普通 Excel 公式（无字段公式配置）：仍交给 Univer 公式引擎求值
            try {
              const r = range || sheet.getRange(row, col);
              if (typeof r.setFormula === 'function') r.setFormula(loadedFormula);
              else r.setValue(loadedFormula);
            } catch (e) {
              console.warn('[LoadLayout] 公式还原失败:', row, col, e);
            }
          } else if ((cell as any).v !== undefined && (cell as any).v !== null) {
            if (range) range.setValue((cell as any).v);
            else sheet.getRange(row, col).setValue((cell as any).v);
          }

          // 还原 Excel 单元格样式（字体/按/颜色/背景/边框等）
          // ⚠️ 字段占位符格的「背景色」默认由 fieldAttr 唯一决定；但如果用户显式配置过背景
          // （styleSource.bg === 'user'），必须保留用户配色，否则设置区域样式后重载会失效。
          const styleSource = (cell as any).styleSource as StyleSource | undefined;
          if (styleSource) {
            styleSourceRef.current[cellKey] = styleSource;
            userStyledCellsRef.current.add(cellKey);
          }
          if (range && (cell as any).s) {
            const restoredStyle = { ...(cell as any).s };
            if (isFieldCell && styleSource?.bg !== 'user') delete restoredStyle.bg;
            applyCellStyle(range, restoredStyle);
          }

          // 属性底色最后应用（唯一决策点），确保 fieldAttr 视觉一定生效
          if (range && isFieldCell) {
            applyFieldAttrStyle(range, loadedMeta as FieldMeta);
            const userBg = styleSource?.bg === 'user' ? (cell as any).s?.bg?.rgb : undefined;
            if (userBg) {
              try { range.setBackgroundColor(userBg); } catch { /* 用户背景还原失败不影响其他属性 */ }
            }
          }
        });
      });

      // 如果 cellData 为空，尝试解析 SpreadJS 兼容格式 (§9.2)
      // data.dataTable?: any[][] - 二维数组格式
      if (cellCount === 0 && data.data?.dataTable) {
        const dataTable = data.data.dataTable;
        for (let row = 0; row < dataTable.length; row++) {
          for (let col = 0; col < (dataTable[row]?.length || 0); col++) {
            const cellValue = dataTable[row][col];
            if (cellValue !== null && cellValue !== undefined && cellValue !== '') {
              // Facade API: getRange(row, col) 返回 FRange
              const range = sheet.getRange(row, col);
              range.setValue(cellValue);
              cellCount++;
            }
          }
        }
      }

      // 还原列宽与行高（与保存对应，确保 Excel 布局尺寸保留）
      if (data.columnData) {
        Object.entries(data.columnData).forEach(([c, d]: [string, any]) => {
          try { sheet.setColumnWidth(Number(c), d.w); } catch { /* 越界忽略 */ }
        });
      }
      if (data.rowData) {
        Object.entries(data.rowData).forEach(([r, d]: [string, any]) => {
          try { sheet.setRowHeight(Number(r), d.h); } catch { /* 越界忽略 */ }
        });
      }

      // 还原合并单元格（参照 §9 网格布局还原）
      // 关键修复：saveLayoutData 已把 mergedCells 捕获进 sheets.sheet1.mergedCells，
      // 但加载侧此前从不重应用合并 → 每次保存/刷新/重载后合并全部丢失，
      // 合并格内的文字因此错位或消失（合并后文字只在主格左上角显示，合并没了文字就「散」到非主格或看不见）。
      // 这里在「值已还原」之后重设合并，合并主格（左上角）已持有正确文字，合并后即正常显示。
      if (data.mergedCells && Array.isArray(data.mergedCells) && data.mergedCells.length) {
        // 先清除工作表中残留的旧合并：清空单元格值时并不会清除合并关系，
        // 不清理直接重应用同名合并可能冲突，或残留已不在布局里的旧合并。
        try {
          const existing = (typeof (sheet as any).getMergeData === 'function' ? (sheet as any).getMergeData() : []) || [];
          if (existing.length) {
            existing.forEach((m: any) => {
              try { if (typeof m.breakApart === 'function') m.breakApart(); } catch { /* 忽略单个 */ }
            });
          }
        } catch (e) {
          console.warn('[LoadLayout] 清除旧合并失败(可忽略):', e);
        }
        let mergeCount = 0;
        data.mergedCells.forEach((m: any) => {
          const rs = Number(m.rowSpan ?? 1);
          const cs = Number(m.colSpan ?? 1);
          if (!m || rs <= 1 && cs <= 1) return; // 非合并格跳过
          const startRow = Number(m.row);
          const startCol = Number(m.col);
          const endRow = startRow + rs - 1;
          const endCol = startCol + cs - 1;
          if (isNaN(startRow) || isNaN(startCol) || endRow < startRow || endCol < startCol) return;
          try {
            // 关键兜底：重新合并(defaultMerge)会清除非主格、只保留主格值。
            // 为避免「值还原时旧合并尚在 / breakApart 清掉了主格值」导致主格为空、文字消失，
            // 这里在 breakApart 之后、merge 之前，从已保存 cellData 显式把合并区域内第一个有值的
            // 单元格内容写回主格(左上角)。与 Univer「只保留主格值」语义一致，确保文字不丢。
            let regionValue: any = null;
            let regionStyle: any = null;
            for (let dr = 0; dr < rs && regionValue === null; dr++) {
              for (let dc = 0; dc < cs; dc++) {
                const c = cellData[startRow + dr]?.[startCol + dc];
                if (c && c.v !== null && c.v !== undefined && c.v !== '') {
                  regionValue = c.v;
                  regionStyle = c.s;
                  break;
                }
              }
            }
            if (regionValue !== null) {
              try { sheet.getRange(startRow, startCol).setValue(regionValue); } catch { /* 忽略单格写入失败 */ }
            }
            // defaultMerge=true：只保留左上角(主格)的值，文字已在主格
            sheet.getRange(startRow, startCol, rs, cs).merge({ defaultMerge: true });
            // 诊断：合并后核对主格值是否还在（排查"合并后文字消失"）
            try {
              const afterVal = sheet.getRange(startRow, startCol).getValue();
              if (regionValue !== null && (afterVal === null || afterVal === undefined || afterVal === '')) {
                console.warn('[LoadLayout] 合并后主格值丢失:', { startRow, startCol, regionValue, afterVal });
              }
            } catch { /* 忽略 */ }
            mergeCount++;
          } catch (e) {
            console.warn('[LoadLayout] 还原合并单元格失败:', startRow, startCol, rs, cs, e);
          }
        });
        if (mergeCount > 0) console.log(`[LoadLayout] 还原合并单元格 ${mergeCount} 个`);
      }

      if (cellCount > 0) {
        message.success(`布局数据加载成功（${cellCount} 个单元格）`);
      }
    } catch (error) {
      console.error('加载布局数据失败:', error);
      message.error('加载布局数据失败');
    } finally {
      isLoadingRef.current = false;
      // 加载完 Map 已重建，强制上报一次（即便集合与上次相同也要同步，
      // 覆盖「父组件重挂载后 gridUsedKeys 被重置为 null」的情况）
      notifyFieldsChanged(true);
    }
  }, [workbook, setCellField, layoutType, readOnly]);

  // ──────────────────────────────────────
  // 保存布局数据（Univer JSON 格式 + SpreadJS 兼容格式）
  // 使用 Facade API (FWorkbook/FWorksheet/FRange)
  // 参照迁移文档 §9.1 - Univer JSON 格式 + §9.2 转换工具
  // ──────────────────────────────────────
  const saveLayoutData = useCallback(() => {
    // 必须用 workbookRef.current：本函数通过 onCommandExecuted / 定时器等多种闭包调用，
    // 闭包里的 workbook 状态可能仍为 null（首帧注册时），导致整段跳过保存。
    const fWorkbook: any = workbookRef.current;
    if (!fWorkbook) return null;

    try {
      // workbook 是 FWorkbook (Facade)
      // 防御：实例可能在 HMR/卸载后被销毁，此时 getActiveSheet() 会抛
      // InjectorAlreadyDisposedError。静默跳过保存，不打错误日志（否则开发期告警刷屏）。
      let sheet: any;
      try {
        sheet = sheetRef.current; // 用缓存的活动表，避免命令执行中 getActiveSheet() 触发 redi 循环依赖
      } catch (disposedErr) {
        console.warn('[Save] Univer 实例已销毁，跳过保存:', (disposedErr as Error)?.message);
        return null;
      }
      if (!sheet) return null;

      // 以「单元格实际是否还有值」为准校正 Map，保证面板置灰与表格真实内容一致
      if (!isPlacingFieldRef.current && !isLoadingRef.current && !isRestoringRef.current) {
        pruneOrphanFieldMeta(sheet);
      }

      // 实时上报当前已放置字段，使面板置灰不依赖后续保存/重载链路
      notifyFieldsChanged();

      console.log('[Save] 保存前 Map keys =', Object.keys(cellFieldMetaMap.current));

      // 动态获取工作表实际行列数：硬编码范围会在工作表行列数不足时抛
      // "Range is out of bounds"（例如实际 22 列却访问第 23 列）
      const sheetMaxRows = typeof sheet.getMaxRows === 'function' ? sheet.getMaxRows() : 50;
      const sheetMaxCols = typeof sheet.getMaxColumns === 'function' ? sheet.getMaxColumns() : 26;
      const maxRow = Math.min(sheetMaxRows, 200);
      const maxCol = Math.min(sheetMaxCols, 50);

      const cellData: Record<string, Record<string, CellDataItem>> = {};
      const dataTable: any[][] = [];
      let hasData = false;

      // 保存自愈支撑结构：
      //  - fieldNameIndex：单元格值→坐标（建立「字段名→实际所在格」索引，用于把错位 meta 搬回去）
      //  - pendingRehome：扫描中发现「meta 落错坐标（当前格是别的字段占位符）」的待修正项，
      //    循环结束后再统一搬回，避免 saveLayoutData 把别的字段内容覆盖掉（「增加行列后覆盖」根因）。
      const fieldNameIndex: Record<string, { r: number; c: number }> = {};
      const pendingRehome: Array<{ fromKey: string; meta: any; fieldName: string }> = [];

      // 扫描期间禁止派发命令：原实现在扫描中途 setValue() 写回（见下方「还原期望值」分支），
      // 命令派发会污染 redi 的 _resolving 栈，导致本次扫描后续 getRange 全部成环
      // （表现为扫到某一格突然抛 FRange CircularDependencyError，如 (61,17)）。
      // 故改为先收集、扫描结束后统一写回。
      const pendingRestore: Array<{ row: number; col: number; expected: string }> = [];

      for (let row = 0; row < maxRow; row++) {
        let rowHasData = false;
        for (let col = 0; col < maxCol; col++) {
          // 直连矩阵读值（零 redi 解析），单个单元格失败不应中断整个保存过程
          let value: any;
          let cellStyle: any = null;
          try {
            value = readCellValueFast(sheet, row, col);
          } catch (rangeErr) {
            console.warn(`[Save] 读取单元格 (${row}, ${col}) 失败，跳过:`, rangeErr);
            continue;
          }

          // 读取原始单元格的公式 f：公式格的计算结果可能为空，不能仅凭 v 判空跳过，
          // 否则「只有公式没有结果值」的格子保存后公式会丢。
          // 性能约束：与 readCellValueFast 一样只走直连矩阵，绝不逐格 getRange（会触发 redi 解析）。
          let cellFormula: string | undefined;
          try {
            const matrix = sheet._worksheet?.getCellMatrix?.();
            const f = matrix?.getValue?.(row, col)?.f;
            if (f) cellFormula = String(f).startsWith('=') ? String(f) : `=${f}`;
          } catch { /* 单格读取失败不影响保存 */ }
          const cellKey = `${row}_${col}`;
          const formulaCfgs = formulaCfgMapRef.current[cellKey];
          const formulaCfg = formulaCfgs?.[0];
          // 布局里必须保存原始字段公式（${字段}），不能保存画布专用的安全替代表达式
          const rawCfgExpr = formulaCfg?.expr ? String(formulaCfg.expr).trim() : '';
          const rawFormula = rawCfgExpr
            ? (rawCfgExpr.startsWith('=') ? rawCfgExpr : `=${rawCfgExpr}`)
            : cellFormula;
          const hasFormula = !!rawFormula || !!(formulaCfgs && formulaCfgs.length);
          const styleSource = styleSourceRef.current[cellKey];
          const hasUserStyle = userStyledCellsRef.current.has(cellKey) || !!styleSource;

          // 跳过空值单元格；公式格和用户显式设置过样式的空白格必须保留
          if ((value === null || value === undefined || value === '') && !hasFormula && !hasUserStyle) continue;

          // 捕获单元格样式（composed，含字体/背景/按等，用于保存后还原 Excel 样式）
          // 仅对非空格或用户显式设置过样式的格子解析，避免保存阶段全量取样式
          try {
            cellStyle = sheet.getRange(row, col).getCellStyleData();
          } catch (styleErr) {
            cellStyle = null;
          }

          // 建立「字段名→实际坐标」索引（首个出现为准），供下方错位 meta 自愈搬回使用
          const idxName = extractFieldNameFromDisplay(value);
          if (idxName && !fieldNameIndex[idxName]) fieldNameIndex[idxName] = { r: row, c: col };

          // 获取字段元数据（从内存 Map）
          let fieldMeta = getCellFieldMeta(row, col);

          // 安全网：明细表标记「值被平移但元数据未平移」时（结构性行/列删除命令未被
          // handleRowColStructural 捕获的兜底场景），按显示值把脱离元数据的标记认领回新坐标，
          // 避免「明细表N」被当成普通文本反复出现、且点击打不开明细。
          if (!fieldMeta && value !== null && value !== undefined && String(value) !== '') {
            const orphan = Object.entries(cellFieldMetaMap.current).find(([k, m]) => {
              if (!m || (m as any).cellType !== 'detailTableMarker') return false;
              const [or, oc] = k.split('_').map(Number);
              let oldVal = '';
              try { oldVal = String(sheet.getRange(or, oc).getValue() ?? ''); } catch { oldVal = ''; }
              // 旧坐标已空（值已被平移走）且显示值（标记文字）匹配 → 认领
              return oldVal === '' && String((m as any).fieldLabel ?? '') === String(value);
            });
            if (orphan) {
              const [ok] = orphan;
              const m = cellFieldMetaMap.current[ok];
              delete cellFieldMetaMap.current[ok];
              cellFieldMetaMap.current[`${row}_${col}`] = m as any;
              fieldMeta = m as any;
            }
          }

          // 关键验证：如果有元数据，检查元数据中的值是否与单元格值匹配
          // 注意：单元格值可能带有图标前缀，需要去除图标后再比较
          if (fieldMeta) {
            // 期望值由 getCellDisplayValue 统一决定（标签→标签文字，字段→${字段名} 占位符）
            if (!isCellValueMatchMeta(value, fieldMeta)) {
              if (fieldMeta.cellType === 'label') {
                // 标签允许修改文字：同步更新 fieldLabel（fieldMeta 是内存 Map 的引用），
                // 保持标签身份并正常保存，避免被当作过期元数据删除
                fieldMeta.fieldLabel = String(value ?? '');
              } else if (fieldMeta.cellType === 'field') {
                // 关键修复：当前单元格是「别的字段」的占位符（meta 坐标错位，而非占位符被破坏）。
                // 若这里强制 setValue(expected) 把期望值写回，会把当前格里「别的字段」的内容覆盖掉
                // （表现为「增加/删除行列后，下面的单元格把其他字段覆盖」）。
                // 正确做法：不覆盖当前格内容，把错位 meta 记录下来，循环结束后搬回它自己字段内容所在坐标。
                const cellName = extractFieldNameFromDisplay(value);
                const metaName = String((fieldMeta as any).fieldName ?? '');
                if (cellName && cellName !== metaName) {
                  console.log(`[Save] 单元格 (${row}, ${col}) 的 meta(${metaName}) 错位：当前格是字段 ${cellName} 的内容，记入待搬回列表`);
                  pendingRehome.push({ fromKey: `${row}_${col}`, meta: fieldMeta, fieldName: metaName });
                } else {
                  // 同字段（仅图标/前缀差异，如只读🔒未刷新）或纯文本占位符被破坏 → 还原期望值，保留元数据
                  const expected = getCellDisplayValue(fieldMeta, formulaCfgMapRef.current, inheritFormulaTargets);
                  console.log(`[Save] 单元格 (${row}, ${col}) 值不匹配，还原为期望值: 实际值="${value}", 期望值="${expected}"`);
                  // 排队到扫描结束后统一写回，避免扫描中途派发命令污染 redi
                  pendingRestore.push({ row, col, expected });
                  value = expected;
                }
              } else if (
                fieldMeta.cellType === 'element' &&
                isElementInlineEditable(String((fieldMeta as any).elementType || ''))
              ) {
                // 可内联编辑元素：把用户编辑的文本写回 elementConfig 的主内容字段，
                // 再按新配置重建显示值。这样画布、预览、保存/重载三者一致，
                // 也不会被「防篡改还原」把用户输入覆盖掉。
                const elementType = String((fieldMeta as any).elementType || '');
                const inlineField = ELEMENT_INLINE_CONTENT_FIELD[elementType];
                const text = parseElementInlineContent(elementType, String(value ?? ''));
                (fieldMeta as any).elementConfig = {
                  ...((fieldMeta as any).elementConfig || {}),
                  [inlineField]: text,
                };
                // fieldMeta 是内存 Map 的引用，显式写回一次确保后续读取拿到新配置
                cellFieldMetaMap.current[`${row}_${col}`] = fieldMeta as any;
                const expected = getCellDisplayValue(fieldMeta);
                pendingRestore.push({ row, col, expected });
                value = expected;
              } else {
                // 明细表标记、以及配置型元素（link/text/multilang/图片/Iframe/门户/标签页，
                // 内容只在配置框/属性面板里改）：原样还原期望值，保持标记不被手工改坏
                const expected = getCellDisplayValue(fieldMeta);
                // 排队到扫描结束后统一写回，避免扫描中途派发命令污染 redi
                pendingRestore.push({ row, col, expected });
                value = expected;
              }
            }
          }

          hasData = true;
          rowHasData = true;

          // 设计态公式格以前导单引号按文本显示，落库时去掉引号，保留原始公式文本
          const layoutValue = formulaCfg && typeof value === 'string' && value.startsWith("'")
            ? value.slice(1)
            : value;

          if (!cellData[row]) cellData[row] = {};

          cellData[row][col] = {
            v: layoutValue,
            // 公式表达式（按formulatxt）：写回布局供预览端 formulaUtils 计算
            ...(rawFormula ? { f: rawFormula } : {}),
            s: cellStyle || undefined,
            ...(styleSource ? { styleSource: { ...styleSource } } : {}),
            fieldMeta: fieldMeta || undefined,
            // 公式配置（名称 / 目标字段 / 触发动作 / 金额大写）：
            // formulaCfgs = 全量列表（一格多公式），formulaCfg = 首条（兼容旧读取方）
            ...(formulaCfgs && formulaCfgs.length ? { formulaCfgs: formulaCfgs.map((c) => ({ ...c })) } : {}),
            ...(formulaCfg ? { formulaCfg: { ...formulaCfg } } : {}),
          } as any;

          // 同时构建 SpreadJS 兼容数据表
          if (!dataTable[row]) dataTable[row] = [];
          dataTable[row][col] = layoutValue;
        }
      }

      // ── 统一写回扫描期间暂存的还原值 ──
      // 必须等扫描结束、并延迟到命令执行外再写：扫描中途派发命令会污染 redi 的 _resolving 栈，
      // 使本次扫描后续所有 getRange 成环（典型：扫到 (61,17) 突然崩）。
      if (pendingRestore.length > 0) {
        setTimeout(() => {
          pendingRestore.forEach(({ row, col, expected }) => {
            try {
              sheet.getRange(row, col).setValue(expected);
            } catch (e) {
              console.warn('[Save] 还原字段显示值失败:', e);
            }
          });
        }, 0);
      }

      // ── 保存自愈：把错位 meta 搬回它自己字段内容所在坐标 ──
      // 结构性操作（增删行列）或历史原因可能导致 cellFieldMetaMap 坐标与单元格实际内容错位
      // （例如 meta 在 (2,1) 但 (2,1) 实际是 field_10 的内容、field_9 内容在 (1,1)）。
      // 若在此处强制 setValue 还原期望值，会把别的字段内容覆盖掉（"增加行列后覆盖"根因）。
      // 因此改为：扫描期只记录 pendingRehome，这里统一把 meta 搬到 fieldNameIndex 指向的真实坐标，
      // 找不到本字段内容（确实被删）才释放该字段。最后用自愈后的地图把 fieldMeta 重新同步进 cellData。
      if (pendingRehome.length) {
        console.log('[Save] 自愈错位 meta 数量 =', pendingRehome.length, JSON.stringify(pendingRehome.map((p) => ({ from: p.fromKey, name: p.fieldName }))));
        // 防碰撞：先整体复制当前地图并删掉所有待搬来源，再把每个 meta 放到其字段内容真实所在坐标
        // （fieldNameIndex 按字段名唯一，home 坐标唯一，sources≠homes，不会产生覆盖冲突）。
        const sources = new Set(pendingRehome.map((p) => p.fromKey));
        const newMap: Record<string, any> = { ...cellFieldMetaMap.current };
        sources.forEach((k) => { delete newMap[k]; });
        pendingRehome.forEach(({ meta, fieldName }) => {
          const home = fieldNameIndex[fieldName];
          if (home) {
            newMap[`${home.r}_${home.c}`] = meta;
          } else {
            // 本字段内容已不在表内 → meta 失效，释放（打墓碑）供重新拖入，绝不破坏当前格内容
            markFieldRemoved(meta);
          }
        });
        cellFieldMetaMap.current = newMap;
        // 自愈后地图已修正，把正确 meta 重新同步进 cellData（rehome 改变了地图坐标）
        Object.keys(cellData).forEach((r) => {
          Object.keys(cellData[r as any]).forEach((c) => {
            cellData[r as any][c as any].fieldMeta = getCellFieldMeta(Number(r), Number(c)) || undefined;
          });
        });
        notifyFieldsChanged();
      }

      // 捕获合并单元格信息（用于预览保留 Excel 网格布局，还原合并单元格）
      let mergedCells: { row: number; col: number; rowSpan: number; colSpan: number }[] = [];
      try {
        const mergeRanges: any[] = typeof (sheet as any).getMergeData === 'function' ? (sheet as any).getMergeData() : [];
        mergedCells = mergeRanges
          .map((m: any) => {
            const r = typeof m.getRange === 'function' ? m.getRange() : (m._range || m);
            return {
              row: r.startRow,
              col: r.startColumn,
              rowSpan: r.endRow - r.startRow + 1,
              colSpan: r.endColumn - r.startColumn + 1,
            };
          })
          .filter((m: any) => m.rowSpan > 1 || m.colSpan > 1);
      } catch (e) {
        console.warn('[Save] 读取合并单元格失败:', e);
      }

      // 合并单元格值归一化：确保「主格(左上角)」持有该合并区域的值与字段元数据。
      // Univer 合并语义是「只保留主格值」，但某些合并路径(如 facade merge)不会把值移到主格；
      // 若主格为空、值落在非主格，重载重新合并(defaultMerge)后将以主格(空)显示 → 文字消失。
      // 这里在保存数据层把区域内第一个有值的单元格值归一到主格，杜绝文字丢失（与 Univer「保留主格值」语义一致）。
      // 关键修复：元数据 fieldMeta 必须随值一起归一到主格！否则重加载后：
      //   - 字段值显示在主格，但 cellFieldMetaMap 把 meta 挂在非主格坐标；
      //   - 右键 hitTest 返回主格坐标 → tier-1/2 都查不到 meta → 只读/可编辑/必填切不动。
      // 这正对应「做了合并/位置变化后偶尔切不动」的成因。
      mergedCells.forEach((m: any) => {
        const sr = m.row;
        const sc = m.col;
        const primaryCell = cellData[sr]?.[sc];
        const primaryHasValue =
          primaryCell && primaryCell.v !== null && primaryCell.v !== undefined && primaryCell.v !== '';
        if (primaryHasValue) return;
        for (let dr = 0; dr < m.rowSpan; dr++) {
          for (let dc = 0; dc < m.colSpan; dc++) {
            const rr = sr + dr;
            const cc = sc + dc;
            const c = cellData[rr]?.[cc];
            if (c && c.v !== null && c.v !== undefined && c.v !== '') {
              const sourceMeta = c.fieldMeta ?? primaryCell?.fieldMeta;
              if (!cellData[sr]) cellData[sr] = {};
              cellData[sr][sc] = {
                ...(primaryCell || { s: c.s }),
                v: c.v,
                ...(sourceMeta ? { fieldMeta: sourceMeta } : {}),
              };
              // 非主格的元数据随值移走，避免残留旧 meta（导致 map 里出现与可见值错位的重复坐标）
              if (sourceMeta && c.fieldMeta) delete c.fieldMeta;
              return; // 只取第一个，与 Univer「保留主格值」一致
            }
          }
        }
      });

      // 诊断：确认每个合并的主格(左上角)值已落到 cellData，用于排查"合并后文字消失"
      if (mergedCells.length) {
        console.log('[Save] 合并主格值核对:', mergedCells.map((m: any) => ({
          row: m.row,
          col: m.col,
          rowSpan: m.rowSpan,
          colSpan: m.colSpan,
          primaryValue: cellData[m.row]?.[m.col]?.v,
        })));
      }

      // 捕获列宽与行高（保留 Excel 布局尺寸，避免保存后列宽/行高丢失）
      const columnData: Record<string, { w: number }> = {};
      const rowData: Record<string, { h: number }> = {};
      for (let c = 0; c < maxCol; c++) {
        try {
          const w = sheet.getColumnWidth(c);
          if (w && w > 0) columnData[c] = { w };
        } catch { /* 读取列宽失败忽略 */ }
      }
      for (let r = 0; r < maxRow; r++) {
        try {
          const h = sheet.getRowHeight(r);
          if (h && h > 0) rowData[r] = { h };
        } catch { /* 读取行高失败忽略 */ }
      }

      // 诊断：本次保存实际写入了多少个 fieldMeta（确认字段元数据是否真的进了持久化 JSON）
      let savedFieldMetaCount = 0;
      Object.values(cellData).forEach((rowData: any) => {
        Object.values(rowData || {}).forEach((cell: any) => {
          if (cell?.fieldMeta) savedFieldMetaCount++;
        });
      });
      console.log('[Save] 写入的 fieldMeta 数量 =', savedFieldMetaCount, 'Map 剩余 keys =', Object.keys(cellFieldMetaMap.current).length);

      if (!hasData) {
        // 关键修复：清空后仍需返回空布局并同步，否则
        // 1) 保存按钮因返回 null 而无法持久化清空结果（问题：清空后保存不了）
        // 2) 面板 usedFieldKeys 仍含已清空字段 → 无法重新拖入（问题：清空后不能重拖）
        console.log('[Save] 没有数据，返回空布局以同步清空状态');
        const emptyResult: any = {
          id: 'wb-' + (formId || sheetName) + '-' + Date.now(),
          sheetOrder: ['sheet1'],
          version: 'univer-v2',
          sheets: {
            sheet1: {
              id: 'sheet1',
              name: sheetName,
              cellData: {},
              rowCount: maxRow,
              colCount: maxCol,
              mergedCells: [],
              columnData: {},
              rowData: {},
            },
          },
          sheetName,
          cellData: {},
          rowCount: maxRow,
          colCount: maxCol,
          spreadCompat: { version: '11.1.0', data: { dataTable: [] } },
        };
        if (selfSavedLayoutsRef.current.size > 6) selfSavedLayoutsRef.current.clear();
        selfSavedLayoutsRef.current.add(emptyResult);
        selfSavedSigRef.current = stableStringify(emptyResult);
        selfSavedSigAltRef.current = selfSavedSigRef.current;
        onLayoutChange(emptyResult);
        return emptyResult;
      }

      // 构建 Univer 格式结果（参照 §9.1）
      const univerFormat: WorkbookLayoutData = {
        id: 'wb-' + (formId || sheetName) + '-' + Date.now(),
        sheetOrder: ['sheet1'],
        version: 'univer-v2',
        sheets: {
          sheet1: {
            id: 'sheet1',
            name: sheetName,
            cellData,
            rowCount: maxRow,
            colCount: maxCol,
            mergedCells,
            columnData,
            rowData,
          },
        },
      };

      // 构建 SpreaJS 兼容结果（参照 §9.2）
      const result = {
        ...univerFormat,
        sheetName,
        // SpreadJS 兼容格式
        spreadCompat: {
          version: '11.1.0',
          data: { dataTable },
        },
      };

      // 通知父组件
      const parentData = {
        [sheetName]: result,
        sheetName,
        cellData,
        rowCount: maxRow,
        colCount: maxCol,
        version: 'univer-v2',
        spreadCompat: result.spreadCompat,
      };

      // 标记「本次变化由本组件保存产生」，避免监听 layoutData 的 effect 回流重载
      if (selfSavedLayoutsRef.current.size > 6) selfSavedLayoutsRef.current.clear();
      selfSavedLayoutsRef.current.add(parentData);
      selfSavedLayoutsRef.current.add(result);
      // 用「内容签名」而非引用记录自保存：父组件 handleLayoutChange 会把数据包进
      // {...data, detailTables} 新对象（引用不等），引用比较会失效 → 死循环重载。
      selfSavedSigRef.current = stableStringify(parentData);
      // 同时记录 result 形状的签名：调用方会以 saveLayoutData() 的返回值（result）再次回调，
      // 后者会覆盖 layoutData，若只记 parentData 则签名永远对不上 → 每次保存都重载。
      selfSavedSigAltRef.current = stableStringify(result);
      onLayoutChange(parentData);
      return result;
    } catch (error) {
      const msg = (error as Error)?.message || '';
      // 实例已销毁（HMR/卸载后的异步保存回调）属预期，静默跳过
      if (msg.includes('InjectorAlreadyDisposed') || msg.toLowerCase().includes('disposed')) {
        console.warn('[Save] Univer 实例已销毁，保存跳过:', msg);
        return null;
      }
      console.error('保存布局数据失败:', error);
      return null;
    }
  }, [workbook, sheetName, formId, onLayoutChange, getCellFieldMeta]);

  // ──────────────────────────────────────
  // 整字段移除：一个字段由「标签格 + 字段占位符格」两格组成，
  // 在 usedFieldKeys 中各自独立计数（${fieldId}_label / ${fieldId}_field）。
  // 清空/删除任意一格时，必须同时清掉另一格并移除两处元数据，
  // 否则面板 usedFieldKeys 仍残留另一格的 key，该字段无法完整重新拖拽。
  // 三个入口共用：onCommandExecuted 清空、防篡改守护定时器、右键「清空」菜单。
  // ──────────────────────────────────────
  const removeFieldCompletely = useCallback((fieldId: string, fieldName?: string) => {
    if (!workbook) return;
    const targetId = String(fieldId ?? '');
    const targetName = String(fieldName ?? '');
    if (!targetId && !targetName) return;

    const sheet: any = sheetRef.current;
    const matchedKeys: string[] = [];
    Object.entries(cellFieldMetaMap.current).forEach(([key, meta]) => {
      if (!meta) return;
      const sameId = targetId && String((meta as any).fieldId ?? '') === targetId;
      const sameName = targetName && String((meta as any).fieldName ?? '') === targetName;
      if (sameId || sameName) matchedKeys.push(key);
    });
    if (matchedKeys.length === 0) return;

    // 程序化清空另一格：标记为回滚态，避免防篡改/守护定时器递归还原或重复保存
    isRestoringRef.current = true;
    try {
      matchedKeys.forEach((key) => {
        const meta = cellFieldMetaMap.current[key];
        // 暂存被移除的元数据（key=fieldId_cellType），供撤销后按显示值原样恢复
        if (meta) removedFieldMetaRef.current[`${String((meta as any).fieldId)}_${(meta as any).cellType}`] = meta as any;
        const [r, c] = key.split('_').map(Number);
        try {
          const rg = sheet?.getRange?.(r, c);
          rg?.setValue?.('');
          // 连同「字段属性」底色一起清除：applyFieldAttrStyle 给字段格上过灰底(只读)/红底(必填)，
          // 只清值会留下色块残留，看起来像字段还在且带着旧属性。清除后格子回到未放置的初始外观。
          rg?.setBackgroundColor?.('');
          rg?.setFontColor?.('');
        } catch { /* 忽略单格失败 */ }
        // 打墓碑：阻止 tier-2 从「旧的持久化 layoutData」把该字段复活并写回 Map/保存结果
        markFieldRemoved(meta);
        delete cellFieldMetaMap.current[key];
      });
    } finally {
      setTimeout(() => { isRestoringRef.current = false; }, 0);
    }
    // 实时上报已放置字段变化，保证面板置灰立即刷新（不依赖后续保存是否成功）
    notifyFieldsChanged();
    // 同步布局：usedFieldKeys 由 layoutData.cellData 推导，cellData 不再含该字段 meta → 可重新拖入
    // 延迟到命令执行结束后保存：removeFieldCompletely 常在 onCommandExecuted(set-range-values/auto-clear) 中触发，命令执行期间 sheet.getRange 会成环
    setTimeout(() => { try { saveLayoutData(); } catch (e) { console.warn('[removeField] 同步布局失败:', e); } }, 0);
  }, [workbook, saveLayoutData]);

  // ──────────────────────────────────────
  // 辅助函数：将后端 fieldHtmlType/fieldType 映射为 FIELD_TYPE_META 的 key
  // ──────────────────────────────────────
  // ──────────────────────────────────────
  // 整行/整列 插入或删除时的元数据坐标重排
  // 一个字段占两格（同行相邻：标签格 + 字段占位符格），cellFieldMetaMap 以固定 `row_col` 为键。
  // 行列结构性变更后：
  //  - 删除：落入删除区间的字段整字段移除（释放 usedFieldKeys，可重新拖拽）；其余字段按平移量上/左移并重排键
  //  - 插入：全部字段按平移量下/右移并重排键（无移除），避免坐标错位导致切属性/命中失效（同类「位置变化」问题）
  // 命令 id：sheet.command.remove-row / remove-col / insert-row / insert-col
  // params.range：删行→startRow/endRow；删列→startColumn/endColumn
  // ──────────────────────────────────────
  const handleRowColStructural = useCallback((commandId: string, params: any) => {
    // 兼容 params.range（单区域）与 params.ranges（数组，部分 Univer 版本/入口用此形状）
    const range = params?.range || (Array.isArray(params?.ranges) ? params.ranges[0] : undefined);
    // 轴/方向判定（兼容两类命令命名）：
    //   ① 旧式/程序式：sheet.command.insert-row / remove-col / delete-rows-confirm ...
    //   ② 右键菜单实际派发：sheet.command.insert-range-move-down-confirm（插入行→内容下移）
    //                        sheet.command.insert-range-move-right-confirm（插入列）
    //                        sheet.command.delete-range-move-up-confirm（删除行→内容上移）
    //                        sheet.command.delete-range-move-left-confirm（删除列）
    // ★ ② 的 id 中既无 "row" 也无 "col"，仅用 (row|col) 判断会漏掉 → Map 零平移 → 字段丢失（本问题根因）。
    //   range-move 系列由 move 方向决定轴：move-down/move-up → 行；move-right/move-left → 列。
    const isRangeMove = /(insert|delete)-range-move-/i.test(commandId);
    const isRow = isRangeMove ? /move-(down|up)/i.test(commandId) : /row/i.test(commandId);
    const isRemove = /(remove|delete)/i.test(commandId);
    const start = range ? (isRow ? (range.startRow ?? range.start) : (range.startColumn ?? range.start)) : null;
    const end = range ? (isRow ? (range.endRow ?? range.end) : (range.endColumn ?? range.end)) : null;
    const canShift = start != null && end != null && end >= start;
    const count = canShift ? (end - start + 1) : 0;
    // delta：删除→坐标 -count（向上/左）；插入→坐标 +count（向下/右）
    const delta = isRemove ? -count : count;

    // 同一次行列操作去重：Univer 会派发 insert-row 与 insert-range-move-*-confirm 等多个命令，
    // 若都执行平移，内存 Map 与公式引用会被移两次（A5 变 A7）。
    if (canShift) {
      const token = `${isRow ? 'r' : 'c'}:${isRemove ? 'del' : 'ins'}:${start}:${end}`;
      const now = Date.now();
      const last = structuralOpTokenRef.current;
      if (last && last.token === token && now - last.at < 120) return;
      structuralOpTokenRef.current = { token, at: now };
    }

    // 标记结构性操作进行中：避免守护定时器 / 单元格变更处理器把 Univer 平移内容造成的"合法位移"
    // 当成手动改格而自动还原（否则会抵消平移 → 字段错位 + 多出）。用 ref 而非闭包变量，
    // 保证任何时机进入此函数都能正确置位。
    isStructuralRef.current = true;
    setTimeout(() => { isStructuralRef.current = false; }, 0);

    // 注意：必须用 sheetRef.current —— onCommandExecuted 监听器在 workbook 仍为 null 的首帧就已注册，
    // 闭包捕获的是 null，会导致平移逻辑整段不执行 → Map 不随内容移动 → 字段错位 + 多出。
    const sheet: any = sheetRef.current;
    if (!sheet) return;

    // ★ 无 range（右键菜单的 *-range-move-*-confirm 命令不携带 params：handler 从当前选区读取、
    //   并以无参方式执行基础命令，故此处拿不到 range）。此时无法做坐标算术，直接交由「内容驱动对位」
    //   reconcileMetaWithContent：它扫描全表、按单元格真实内容把每个字段的元数据搬回正确坐标，
    //   对插入/删除行或列完全等价且更稳。删除的字段其占位符已不在表中 → reconcile 会整字段移除并释放面板。
    if (!range) {
      try { reconcileMetaWithContent(sheet); } catch (e) { console.warn('[RowColStructural] 内容对位失败:', e); }
      // 同步布局 + 广播（延迟到命令执行结束后，避免命令执行期间 sheet.getRange 成环）
      setTimeout(() => { try { saveLayoutData(); } catch (e) { console.warn('[RowColStructural] 同步布局失败:', e); } }, 0);
      notifyFieldsChanged();
      return;
    }

    // 删除模式：收集落入删除区间的字段 key（整字段移除，含其相邻那格）
    const doomedKeys = new Set<string>();
    if (isRemove && canShift) {
      Object.entries(cellFieldMetaMap.current).forEach(([key, meta]) => {
        if (!meta) return;
        const [r, c] = key.split('_').map(Number);
        const pos = isRow ? r : c;
        if (pos >= start && pos <= end) doomedKeys.add(key);
      });
    }

    // 重建 map：删除 doomed 字段两格；存活字段按 delta 平移重排键
    const newMap: Record<string, any> = {};
    const survivorsToClear: Array<{ r: number; c: number }> = []; // doomed 字段里落在区间外、需清值的那格（如删列时只剩另一列的那格）
    Object.entries(cellFieldMetaMap.current).forEach(([key, meta]) => {
      if (!meta) return;
      const [r, c] = key.split('_').map(Number);
      if (doomedKeys.has(key)) {
        const pos = isRow ? r : c;
        if (pos < start || pos > end) survivorsToClear.push({ r, c });
        markFieldRemoved(meta); // 打墓碑：整字段被删，防 tier-2 从旧 layoutData 复活
        return;
      }
      const pos = isRow ? r : c;
      // 仅「落在变更点之后」的字段才需要平移（与 Univer 实际移动单元格内容的规则一致，
      // 否则全部字段统一 +/-count 会让内存 Map 与表格真实内容错位 → 字段/字段名错位且"多出来"）：
      //  - 插入（delta=+count）：pos >= start 的字段整体下移/右移 count（pos<start 不动）
      //  - 删除（delta=-count）：pos > end 的字段整体上移/左移 count（pos<start 不动；pos∈[start,end]已被 doomed 移除）
      const shouldShift = canShift && (isRemove ? pos > end : pos >= start);
      const shift = shouldShift ? delta : 0;
      const nr = isRow ? r + shift : r;
      const nc = isRow ? c : c + shift;
      newMap[`${nr}_${nc}`] = meta;
    });
    cellFieldMetaMap.current = newMap;

    // 公式配置 / 样式标记跟随行列平移；表达式里的 A1 引用也要同步调整。
    // 即使公式格本身不移动，只要它引用了变更点之后的行列，表达式仍要平移。
    const customKeys = new Set<string>([
      ...Object.keys(formulaCfgMapRef.current),
      ...Object.keys(styleSourceRef.current),
      ...Array.from(userStyledCellsRef.current),
    ]);
    const exprShift = {
      rowDelta: isRow ? delta : 0,
      colDelta: isRow ? 0 : delta,
      rowStart: isRow ? (isRemove ? end + 1 : start) : 0,
      colStart: isRow ? 0 : (isRemove ? end + 1 : start),
    };
    const shiftedKeys = new Set<string>();
    customKeys.forEach((key) => {
      const [r, c] = key.split('_').map(Number);
      if (!Number.isFinite(r) || !Number.isFinite(c)) return;
      const pos = isRow ? r : c;
      if (isRemove && canShift && pos >= start && pos <= end) {
        delete formulaCfgMapRef.current[key];
        delete styleSourceRef.current[key];
        userStyledCellsRef.current.delete(key);
        return;
      }
      const shouldShift = canShift && (isRemove ? pos > end : pos >= start);
      if (!shouldShift) return;
      const nr = isRow ? r + delta : r;
      const nc = isRow ? c : c + delta;
      const newKey = `${nr}_${nc}`;
      moveCustomCellState(key, newKey, exprShift);
      // 新旧 key 都记为已处理：下方遍历的是搬移后的新 key，否则同一配置会被平移两次
      shiftedKeys.add(key);
      shiftedKeys.add(newKey);
    });
    // 未随格移动的公式配置也要修正表达式引用
    Object.keys(formulaCfgMapRef.current).forEach((key) => {
      if (shiftedKeys.has(key)) return;
      const list = formulaCfgMapRef.current[key];
      if (!list) return;
      formulaCfgMapRef.current[key] = list.map((c) => ({ ...c, expr: shiftFormulaRefs(c.expr, exprShift) }));
    });

    // 平移后做一次内容驱动自愈：纠正任何「双重平移/边界错位」残留
    try { reconcileMetaWithContent(sheet); } catch (e) { /* 自愈失败不阻断后续保存/广播 */ }

    // 删列场景：同字段存活那格仍在表里，清掉其占位符值（行删除时同字段两格都在删除行内，无残留）
    if (isRemove && survivorsToClear.length) {
      isRestoringRef.current = true;
      try {
        survivorsToClear.forEach(({ r, c }) => {
          try { sheet?.getRange?.(r, c)?.setValue?.(''); } catch { /* 忽略单格失败 */ }
        });
      } finally {
        setTimeout(() => { isRestoringRef.current = false; }, 0);
      }
    }

    // 同步布局：删除的行/列已不在 sheet，存活字段按新坐标落库；usedFieldKeys 释放被删字段 → 可重新拖入
    // 延迟到命令执行结束后保存：本函数由 onCommandExecuted 结构性命令同步触发，命令执行期间 sheet.getRange 会成环
    setTimeout(() => { try { saveLayoutData(); } catch (e) { console.warn('[RowColStructural] 同步布局失败:', e); } }, 0);
    // 即便 saveLayoutData 因实例已销毁等提前 return，也强制广播一次最新已放置字段，确保面板立即刷新
    notifyFieldsChanged();
  }, [workbook, saveLayoutData, moveCustomCellState]);

  // ──────────────────────────────────────
  // 拖拽移动单元格（MoveRangeCommand，底层 sheet.mutation.move-range）
  // 移动后内容去了新坐标、源坐标变空，但 cellFieldMetaMap 仍以固定 row_col 为键；
  // 若不及时重排，守护定时器会把「源坐标空了的字段」当成清空而整字段删除 → 字段凭空消失。
  // 这里按 from→to 的位移把落入 fromRange 的 meta 整体迁到 toRange（标签+字段同位移，保持相邻）。
  // 命令 id：sheet.command.move-range；params：{ fromRange, toRange }
  // ──────────────────────────────────────
  const handleMoveRange = useCallback((fromRange: any, toRange: any) => {
    if (!fromRange || !toRange) return;
    // 结构性行/列增删期间（handleRowColStructural 已设置 isStructuralRef 并负责平移地图），
    // 其内部派发的整幅 move-range 必须跳过，否则会与 handleRowColStructural 双重平移 →
    // meta 坐标比单元格内容多移一行/列 → 错位且"覆盖"。用 ref 而非维度猜测，避免漏判。
    if (isStructuralRef.current) {
      console.log('[MoveRange] 结构性操作进行中，跳过（交由 handleRowColStructural 统一平移）');
      return;
    }
    const fR0 = fromRange.startRow, fR1 = fromRange.endRow;
    const fC0 = fromRange.startColumn, fC1 = fromRange.endColumn;
    if ([fR0, fR1, fC0, fC1, toRange.startRow, toRange.startColumn].some((v) => v == null)) return;
    const dRow = toRange.startRow - fR0;
    const dCol = toRange.startColumn - fC0;

    // 关键修复：Univer 删除/插入行或列时，内部会用 move-range 把整块内容上/下/左/右平移来压缩/腾位，
    // 这条 move-range 与 onCommandExecuted 里的 remove-row/insert-row（handleRowColStructural）是「同一动作」，
    // 若这里再次平移 Map，会与 handleRowColStructural 的平移叠加 → 字段/字段名被平移两次 → 错位且"多出"。
    // 因此：仅当移动是「整行宽（列从 0 到末列）的纵向平移」或「整列高（行从 0 到末行）的横向平移」时，
    // 判定为结构性行/列变更，跳过此处处理，交由 handleRowColStructural 统一平移（避免双重平移）。
    // 普通用户拖拽（局部范围、非整幅）仍正常处理。
    try {
      const sheet = sheetRef.current;
      if (sheet) {
        const maxCols = typeof sheet.getMaxColumns === 'function' ? sheet.getMaxColumns() : 50;
        const maxRows = typeof sheet.getMaxRows === 'function' ? sheet.getMaxRows() : 200;
        const fullWidth = fC0 <= 0 && fC1 >= maxCols - 1;   // 覆盖全部列 → 行结构性变更
        const fullHeight = fR0 <= 0 && fR1 >= maxRows - 1;  // 覆盖全部行 → 列结构性变更
        if (dRow !== 0 && fullWidth) return;  // 删除/插入行：整行宽上/下平移，跳过
        if (dCol !== 0 && fullHeight) return; // 删除/插入列：整列高左/右平移，跳过
      }
    } catch { /* 取行列数失败不阻断拖拽处理 */ }

    const newMap: Record<string, any> = { ...cellFieldMetaMap.current };
    const toMove: Array<{ key: string; meta: any; nr: number; nc: number }> = [];
    Object.entries(newMap).forEach(([key, meta]) => {
      if (!meta) return;
      const [r, c] = key.split('_').map(Number);
      if (r >= fR0 && r <= fR1 && c >= fC0 && c <= fC1) {
        toMove.push({ key, meta, nr: r + dRow, nc: c + dCol });
        delete newMap[key];
      }
    });
    // 公式配置 / 样式标记随同位移；表达式里的 A1 引用也按 dRow/dCol 平移
    const customKeys = new Set<string>([
      ...Object.keys(formulaCfgMapRef.current),
      ...Object.keys(styleSourceRef.current),
      ...Array.from(userStyledCellsRef.current),
    ]);
    const customToMove: Array<{ key: string; nr: number; nc: number }> = [];
    customKeys.forEach((key) => {
      const [r, c] = key.split('_').map(Number);
      if (!Number.isFinite(r) || !Number.isFinite(c)) return;
      if (r >= fR0 && r <= fR1 && c >= fC0 && c <= fC1) {
        customToMove.push({ key, nr: r + dRow, nc: c + dCol });
      }
    });
    if (toMove.length === 0 && customToMove.length === 0) return;

    toMove.forEach(({ key, meta, nr, nc }) => {
      const nk = `${nr}_${nc}`;
      if (!newMap[nk]) newMap[nk] = meta;
      else console.warn('[MoveRange] 目标坐标已存在字段 meta，跳过该格避免覆盖:', nk);
    });
    cellFieldMetaMap.current = newMap;
    const moveShift = { rowDelta: dRow, colDelta: dCol };
    customToMove.forEach(({ key, nr, nc }) => moveCustomCellState(key, `${nr}_${nc}`, moveShift));
    // 延迟到命令执行结束后保存：本函数由 onCommandExecuted(move-range) 同步触发，命令执行期间 sheet.getRange 会成环
    setTimeout(() => { try { saveLayoutData(); } catch (e) { console.warn('[MoveRange] 同步布局失败:', e); } }, 0);
  }, [workbook, saveLayoutData, moveCustomCellState]);

  const mapToFieldType = (field: any): FieldType => {
    // 后端字段定义（带 fieldHtmlType）：按统一编码映射。
    // ⚠️ 本系统 fieldHtmlType=3 是「浏览按钮」（人力资源 / 多人力资源 / 部门 …），
    //    旧实现按 既有规范 原生编码把 3 当「选择框」、2 当「浏览按钮」，
    //    导致浏览按钮字段被渲染成无选项的空 Select（预览里看不到任何类型信息）。
    const htmlType = Number(field?.fieldHtmlType ?? field?.fieldhtmltype ?? 0);
    if (htmlType > 0) {
      const mapped = mapFieldToControlType(field) as FieldType;
      return FIELD_TYPE_META[mapped] ? mapped : 'text';
    }
    // 设计器内置静态字段（未绑定后端字段）：自身 type 即控件类型
    const raw = String(field?.type || '') as FieldType;
    return FIELD_TYPE_META[raw] ? raw : 'text';
  };

  // ──────────────────────────────────────
  // 在主表画布插入「明细表标记」格（cellType=detailTableMarker）。
  // 按doInsertDetail：在活动单元格写入带样式的标记，标记携带 detailTable 序号；
  // 点击该标记由父组件 onDetailMarkerOpen 打开对应明细表的独立 Excel 画布。同一明细表只插入一个标记。
  // ──────────────────────────────────────
  const insertDetailMarker = (
    detailTableIdx: number,
    title?: string,
    rowOverride?: number,
    colOverride?: number,
  ): boolean => {
    try {
      if (!workbook) return false;
      const sheet: any = sheetRef.current;
      if (!sheet) return false;

      // 已存在该明细表的标记则不重复插入
      const already = Object.values(cellFieldMetaMap.current).some(
        (m) => (m as any).cellType === 'detailTableMarker' && Number((m as any).detailTable) === detailTableIdx,
      );
      if (already) return true;

      // 重插场景：此前可能因删除/清空被打了墓碑，需清掉，否则 tier-2/3 兜底会把它当「已移除」再次清理，导致重插后失效
      removedFieldKeysRef.current.delete(`detailMarker_${detailTableIdx}_detailTableMarker`);

      // 落点：初始化向导显式传入行列；手工插入时优先活动单元格，再回退 (0,0)
      let r = 0;
      let c = 0;
      if (typeof rowOverride === 'number' && typeof colOverride === 'number') {
        r = rowOverride;
        c = colOverride;
      } else {
        try {
          const sel = sheet.getSelection?.();
          const arr = Array.isArray(sel) ? sel : (sel?.selection || [sel]);
          const cur = arr?.[0];
          r = cur?.actualRow ?? cur?.row ?? cur?.startRow ?? lastSelectionCellRef.current?.row ?? 0;
          c = cur?.actualColumn ?? cur?.col ?? cur?.startColumn ?? lastSelectionCellRef.current?.col ?? 0;
        } catch { /* 取活动单元格失败用回退坐标 */ }
      }

      // 同一行最多 5 个明细表（与预览「一行多明细表横向并排」一致；也避免单行被过多明细表撑爆）
      const maxC = typeof sheet.getMaxColumns === 'function' ? sheet.getMaxColumns() : 50;
      let rowMarkerCount = 0;
      for (let cc = 0; cc < maxC; cc++) {
        const m = getCellFieldMeta(r, cc);
        if (m && m.cellType === 'detailTableMarker') rowMarkerCount++;
      }
      if (rowMarkerCount >= 5) {
        message.warning('同一行最多只能放置 5 个明细表');
        return false;
      }

      const label = title || `明细表${detailTableIdx}`;
      const markerMeta: FieldMeta = {
        fieldId: `detailMarker_${detailTableIdx}`,
        fieldName: '',
        fieldLabel: label,
        fieldType: 'label',
        cellType: 'detailTableMarker',
        detailTable: detailTableIdx,
        required: false,
        readonly: false,
      };

      isPlacingFieldRef.current = true;
      setCellField(workbook, sheet, r, c, markerMeta);
      notifyFieldsChanged();

      const data = saveLayoutData();
      if (data) onLayoutChange(data);

      setTimeout(() => { isPlacingFieldRef.current = false; }, 200);
      return true;
    } catch (e) {
      console.error('[insertDetailMarker] 插入明细表标记失败:', e);
      isPlacingFieldRef.current = false;
      message.error('插入明细表标记失败');
      return false;
    }
  };

  // ──────────────────────────────────────
  // 将字段放置到指定单元格
  // 使用 Facade API (FWorkbook/FWorksheet/FRange)
  // 参照迁移文档 §5.3 字段绑定（setTag → setNote）
  // ──────────────────────────────────────
  const handleFieldDrop = useCallback((field: any, row: number, col: number) => {
  if (!workbook) return;
  // 拖放事件可能处于 Univer 内部 drop 命令执行中，命令期间调用 facade（getRange/setValue）会触发 redi 循环依赖，
  // 故整段处理逻辑延迟到命令执行结束后（drop 事件派发完成）再执行
  setTimeout(() => {
  try {
      // 优先使用 window.__pendingField，它包含完整的字段信息
      const actualField = (window as any).__pendingField || field;

      console.log('[handleFieldDrop] 字段信息:', {
        fromParam: field,
        fromWindow: (window as any).__pendingField,
        actualField,
      });

      const fWorkbook: any = workbook;
      // 用缓存的活动表，避免 drop 事件（可能处于 Univer 内部 drop 命令执行中）里再调 getActiveSheet() 触发 redi 循环依赖
      const sheet = sheetRef.current;

      // 区分标签与字段（FieldPalette 拖动时写入 type：formLabel=标签 / formField=字段）
      const isLabel = actualField.type === 'formLabel';

      // ── 唯一性校验：同一个字段（按 字段ID/字段名 + 标签/字段 区分）只能拖入一次 ──
      // 依据 cellFieldMetaMap 动态计算已放置的字段，因此：
      // - 清空单元格（移除字段）后自动释放，可再次拖入
      // - 刷新页面/加载布局后自动保持正确，无需额外持久化
      //
      // 身份标识同时用 fieldId 与 fieldName 两套：fieldName 是数据绑定的真实身份
      // （占位符为 ${fieldName}），当 id 字段缺失或前后取值不一致时仍能正确识别同一字段。
      const fieldIdOf = (f: any) =>
        String(f?.id ?? f?.fieldId ?? f?.fieldid ?? f?.field_code ?? '');
      const dropFieldId = fieldIdOf(actualField);
      const dropName = String(actualField.fieldName || actualField.name || '');
      const dropLabel = String(actualField.fieldLabel || actualField.label || '');
      const dropType = isLabel ? 'label' : 'field';
      const dropIdKey = `${dropFieldId}_${dropType}`;
      const dropNameKey = `${dropName}_${dropType}`;

      // 内存 Map 已放置的标识集合（id / name 两套）
      const mapEntries = Object.values(cellFieldMetaMap.current) as any[];
      const placedInMapById = mapEntries.some(
        (meta) => `${String(meta?.fieldId ?? '')}_${meta?.cellType}` === dropIdKey
      );
      const placedInMapByName = !!dropName && mapEntries.some(
        (meta) => meta?.cellType === dropType && String(meta?.fieldName ?? '') === dropName
      );

      // 兜底：刷新页面后内存 Map 需等 loadLayoutData 重建，可能因时序异常为空；
      // 此时查一次持久化布局数据（同时覆盖 id / name）。
      const layoutFields = collectPlacedFields(layoutDataRef.current);
      const placedInLayoutById = layoutFields.byId.has(dropIdKey);
      const placedInLayoutByName = !!dropName && layoutFields.byName.has(dropNameKey);

      // 3) 兜底之二：直接扫描当前 Excel 表格，看是否已存在该字段的占位符 / 标签文字。
      //    刷新页面后，loadLayoutData 可能因时序把 cellFieldMetaMap 清空，但字段仍真实画在表格里
      //    （只剩显示值、丢了元数据）。此时前两种校验都查不到，会出现"重复拖入未被拦截"。
      //    直接扫表格单元格的值最可靠：字段占位符为 ${fieldName}，标签为标签文字。
      let placedInSheet = false;
      let zombieCell: { r: number; c: number } | null = null;
      if (dropName) {
        try {
          const maxR = typeof sheet.getMaxRows === 'function' ? Math.min(sheet.getMaxRows(), 200) : 50;
          const maxC = typeof sheet.getMaxColumns === 'function' ? Math.min(sheet.getMaxColumns(), 50) : 26;
          for (let r = 0; r < maxR && !placedInSheet; r++) {
            for (let c = 0; c < maxC; c++) {
              const v: any = readCellValueFast(sheet, r, c);
              if (v == null || v === '') continue;
              const sv = String(v);
              // 拖「标签」时必须排除字段占位符格 ${xx}：占位符文本「${field_12}」本身包含
              // 「field_12」，会命中 sv.includes(dropName) 而被误判为「标签残留僵尸格」，
              // 随后被 setValue('') 清空 → 先拖 ${xx} 字段、再拖标签时该字段丢失。
              const hit =
                (dropType === 'field' && sv.includes('${' + dropName + '}')) ||
                (dropType === 'label' && !sv.includes('${') &&
                  ((dropName && sv.includes(dropName)) || (dropLabel && sv.includes(dropLabel))));
              if (hit) { placedInSheet = true; zombieCell = { r, c }; break; }
            }
          }
        } catch (scanErr) {
          console.warn('[DropCheck] 扫描表格失败:', scanErr);
        }
      }

      // 真正"已放置"= 内存 Map 或持久化布局里有完整元数据（id / name 两套）。
      // 仅 placedInSheet 命中（表格残留占位符值、但无元数据）属于刷新后常见的"僵尸格"，
      // 不应拒绝，而应允许重新绑定元数据（否则会出现"值在了却永远查不到元数据"的死循环）。
      // 已显式删除（墓碑）的字段必须放行：墓碑是"用户主动清空"的标记，即便 Map / 持久化布局 /
      // 表格残留值因时序仍判为"已放置"，也应允许重新拖入，否则会出现"清空后永远无法再拖入"的死循环。
      const wasExplicitlyRemoved = removedFieldKeysRef.current.has(dropIdKey) ||
        (dropName && removedFieldKeysRef.current.has(`${dropName}_${dropType}`));
      const properlyPlaced =
        !wasExplicitlyRemoved &&
        (placedInMapById || placedInMapByName || placedInLayoutById || placedInLayoutByName);

      // ── 诊断日志：定位"重复拖入未被拦截"的根因 ──
      console.log('[DropCheck] 校验', {
        dropIdKey,
        dropNameKey,
        actualFieldType: actualField?.type,
        actualFieldId: actualField?.id,
        actualFieldFieldId: actualField?.fieldId,
        actualFieldName: actualField?.fieldName,
        mapEntries: mapEntries.map((m) => `${String(m?.fieldId)}|${String(m?.fieldName)}|${m?.cellType}`),
        layoutById: Array.from(layoutFields.byId),
        layoutByName: Array.from(layoutFields.byName),
        layoutShape: layoutDataRef.current ? Object.keys(layoutDataRef.current) : null,
        placedInSheet,
        zombieCell,
        result: { properlyPlaced, placedInSheet },
      });

      // 有完整元数据的真实重复 → 拒绝
      if (properlyPlaced) {
        console.log(`[handleFieldDrop] 字段已拖入，拒绝重复放置: ${dropIdKey}`);
        message.warning('该字段已拖入表格，不能重复拖动；如需调整请先清空原单元格');
        return;
      }

      // 僵尸格（仅残留值、无元数据）：重新绑定。若残留值位于其他单元格，先清空以免重复。
      // 安全护栏：目标格若仍持有有效字段元数据，说明它是正常放置的字段（很可能是同一字段的
      // 另一半，例如已放置的 ${xx} 占位符），绝不能当作僵尸格清空，否则会误删字段。
      if (placedInSheet && zombieCell && (zombieCell.r !== row || zombieCell.c !== col)) {
        const zombieMeta = cellFieldMetaMap.current[`${zombieCell.r}_${zombieCell.c}`];
        if (zombieMeta) {
          console.log(
            `[handleFieldDrop] (${zombieCell.r}, ${zombieCell.c}) 仍是有效字段格（${String((zombieMeta as any).fieldId)}/${(zombieMeta as any).cellType}），跳过清空`
          );
        } else {
          try {
            const zr = sheet.getRange(zombieCell.r, zombieCell.c);
            if (zr && typeof zr.setValue === 'function') zr.setValue('');
            console.log(`[handleFieldDrop] 清空僵尸占位符格 (${zombieCell.r}, ${zombieCell.c}) 以重新绑定`);
          } catch (clearErr) {
            console.warn('[handleFieldDrop] 清空僵尸格失败:', clearErr);
          }
        }
      }

      // 解析正确的 fieldType：
      // - 标签 → 固定为 label（静态文本，不参与数据绑定）
      // - 字段 → 后端字段需映射 fieldHtmlType，静态字段直接使用 type
      const resolvedType: FieldType = isLabel
        ? 'label'
        : (actualField.type === 'formField' || actualField.fieldHtmlType
            ? mapToFieldType(actualField)
            : (actualField.type as FieldType));

      // 预置字段属性（属性面板可设）：优先 fieldAttr(0-3)，其次 required/readonly 推导，最后初始可编辑(2)。
      // 标签不参与字段属性。特殊字段（标题/签字/密级等）按 既有规范 规则归一化。
      const presetAttrRaw = Number((actualField as any).fieldAttr);
      const presetAttr = Number.isFinite(presetAttrRaw) && presetAttrRaw >= 0 && presetAttrRaw <= 3
        ? presetAttrRaw
        : (actualField.required ? 3 : actualField.readonly ? 1 : INITIAL_FIELD_ATTR);
      const resolvedAttr = isLabel ? undefined : normalizeFieldAttr(actualField, presetAttr);

      // 构造完整的字段元数据
      const fieldMeta: FieldMeta = {
        fieldId: String(actualField.id || actualField.fieldId || ''),
        fieldName: actualField.fieldName || '',
        fieldLabel: actualField.fieldLabel || actualField.label || '',
        fieldType: resolvedType,
        cellType: isLabel ? 'label' : 'field',
        // 后端字段类型原样透传：预览页靠它把「浏览按钮」还原成「人力资源 / 多人力资源 …」等具体类型。
        // 只存 fieldType（控件类型）会丢失细类，预览就只能显示一个空下拉框。
        fieldHtmlType: Number(actualField.fieldHtmlType ?? actualField.fieldhtmltype ?? 0) || undefined,
        fieldTypeNum: Number(actualField.fieldType ?? actualField.fieldtype ?? 0) || undefined,
        browserType: resolveBrowserType(actualField),
        // 标签是静态说明文本：不参与「只读 / 必填 / 可编辑」等字段属性（不显示状态），
        // 但仍完整保留可拖动与放置能力。
        required: isLabel ? false : resolvedAttr === 3,
        readonly: isLabel ? false : resolvedAttr === 1,
        // 字段属性：取属性面板预设（0不显示/1只读/2可编辑/3必填），不再强制盖成可编辑(2)。
        fieldAttr: resolvedAttr,
        // 禁止手工编辑：仅 可编辑/必填 有效
        onlyShow: isLabel ? false : (!!(actualField as any).onlyShow && (resolvedAttr === 2 || resolvedAttr === 3)),
        defaultValue: actualField.defaultValue || '',
        placeholder: actualField.placeholder || '',
        length: actualField.length || (FIELD_TYPE_META[resolvedType] as any)?.maxLength,
        tooltip: actualField.tooltip || '',
        options: actualField.options || [],
      };

      // 写入字段元数据到单元格
      console.log('[handleFieldDrop] 准备放置字段:', {
        fieldLabel: fieldMeta.fieldLabel,
        row,
        col,
        cellKey: `${row}_${col}`,
      });

      // ── 明细表字段（detailTable>0）在主画布中的处理 ──
      // 按：主表画布不直接摆放明细字段，而是插入「明细表标记」并打开该明细表的
      // 独立 Excel 画布；字段的实际摆放发生在子画布（isDetailCanvas=true 时走普通落位）。
      const dtIdxDetail = Number(actualField?.detailTable ?? 0);
      const autoInitActive = (window as any).__autoInitFieldsActive === true;
      if (dtIdxDetail > 0 && fieldMeta.fieldName && !isDetailCanvas) {
        insertDetailMarker(dtIdxDetail);
        if (!autoInitActive) {
          onDetailMarkerOpenRef.current?.(dtIdxDetail);
          message.success(`已插入「明细表${dtIdxDetail}」标记，请在明细表画布中编辑字段`);
        }
        return;
      }

      // 标记正在放置字段，避免触发重新加载
      isPlacingFieldRef.current = true;
      setCellField(workbook, sheet, row, col, fieldMeta);
      // 立即上报已放置字段，使面板置灰无需等待 saveLayoutData 的全表扫描
      notifyFieldsChanged();

      if (!autoInitActive) {
        message.success(
          `字段 "${fieldMeta.fieldLabel}" 已放置到单元格 (${row + 1}, ${String.fromCharCode(65 + col)})`
        );
      }

      // 自动触发保存
      const data = saveLayoutData();
      if (data) {
        onLayoutChange(data);
      }

      // 延迟重置标记，确保 layoutData 变化已被处理
      setTimeout(() => {
        isPlacingFieldRef.current = false;
      }, 200);
    } catch (error) {
      console.error('放置字段失败:', error);
      message.error('放置字段失败');
      isPlacingFieldRef.current = false;
    }
    }, 0);
  }, [workbook, setCellField, saveLayoutData, onLayoutChange]);

  /**
   * 插入/修改公式后，若目标字段尚未放到当前画布，自动按字段定义落格。
   * 落点：公式格下方同列第一个空格；下方占用则向右侧列找，最多 3 列 / 60 行。
   * 已放置的同名字段不重复插入，只刷新（fx）显示。
   */
  const autoPlaceFormulaTargetField = useCallback((row: number, col: number, destField?: string) => {
    const name = normalizeFormulaFieldName(destField);
    if (!name || isLoadingRef.current || isRestoringRef.current || isStructuralRef.current) return;
    const sheet = sheetRef.current;
    if (!sheet) return;

    const alreadyPlaced = Object.values(cellFieldMetaMap.current).some(
      (m: any) => m?.cellType === 'field' && String(m.fieldName || '') === name,
    );
    if (alreadyPlaced) {
      refreshFormulaTargetDisplay(name);
      return;
    }

    const dtOf = (f: any) => Number(f?.detailTable ?? f?.detailtable ?? 0);
    const wantedDt = Number(detailTableFilterIdx ?? 0);
    const rawDef = allFieldDefsRef.current.find((f) => {
      if (normalizeFormulaFieldName(f?.fieldName) !== name) return false;
      // 主表字段的 detailTable 为 -1/0/空，明细表字段为正数
      return isDetailCanvas ? dtOf(f) === wantedDt : dtOf(f) <= 0;
    });
    if (!rawDef) {
      console.warn('[AutoPlaceFormulaTarget] 未找到目标字段定义:', name, '字段定义数=', allFieldDefsRef.current.length);
      return;
    }
    const fieldDef = { ...rawDef, type: rawDef.type || 'formField' };

    const isFree = (r: number, c: number): boolean => {
      if (r < 0 || c < 0 || r >= 1000 || c >= 50) return false;
      const key = `${r}_${c}`;
      if (cellFieldMetaMap.current[key] || formulaCfgMapRef.current[key]) return false;
      const v = readCellValueFast(sheet, r, c);
      return v === null || v === undefined || v === '';
    };

    let target: { r: number; c: number } | null = null;
    for (let c = col; c <= Math.min(col + 2, 49) && !target; c++) {
      for (let r = c === col ? row + 1 : row; r < Math.min(row + 60, 999); r++) {
        if (isFree(r, c)) { target = { r, c }; break; }
      }
    }
    if (!target) return;
    handleFieldDrop(fieldDef, target.r, target.c);
  }, [handleFieldDrop, isDetailCanvas, detailTableFilterIdx, refreshFormulaTargetDisplay]);

  // ──────────────────────────────────────
  // 显示模板「初始化」：把字段面板里的字段标签和字段批量写入空布局
  // 已有字段的布局保持原样，避免覆盖用户已排好的版式。
  // ──────────────────────────────────────
  const autoInitSigRef = useRef('');
  const autoInitStartedRef = useRef(false);
  const autoInitTimersRef = useRef<number[]>([]);
  useEffect(() => {
    if (!initialized || !workbook || !autoInitFields || autoInitFields.length === 0) return undefined;
    if (autoInitStartedRef.current) return undefined;

    const allDefs = autoInitFields.filter(Boolean);
    const fieldAttrs = autoInitConfig?.fieldAttrs || {};
    const keyOf = (f: any) => String(f.id || f.fieldId || f.fieldName || '');
    const dtOf = (f: any) => Number(f.detailTable ?? f.detailtable ?? 0);
    // 主表字段在前；明细表按序号升序排在最后，每个明细表只落一个标记
    const ordered = [...allDefs].sort((a, b) => {
      const da = dtOf(a);
      const db = dtOf(b);
      if (da === db) return Number(a.fieldOrder ?? 0) - Number(b.fieldOrder ?? 0);
      if (da <= 0) return -1;
      if (db <= 0) return 1;
      return da - db;
    });
    const seenDetail = new Set<number>();
    const defs = ordered.filter((f) => {
      if (fieldAttrs[keyOf(f)]?.show === false) return false;
      const dt = dtOf(f);
      if (dt > 0 && !isDetailCanvas) {
        if (seenDetail.has(dt)) return false;
        seenDetail.add(dt);
      }
      return true;
    });
    console.log('[AutoInitFields] ready', {
      initialized,
      hasWorkbook: !!workbook,
      all: allDefs.length,
      visible: defs.length,
      columns: autoInitConfig?.columns,
      layoutShape: layoutDataRef.current ? Object.keys(layoutDataRef.current) : [],
    });
    if (!defs.length) return undefined;
    // 既有规范 主表按「每行两组标签+字段」排布，至少 4 个物理列
    const columns = Math.max(4, Number(autoInitConfig?.columns) || 4);
    const sig = `${formId || ''}|${columns}|${JSON.stringify(fieldAttrs)}|${defs.map((f) => keyOf(f)).join(',')}`;
    if (autoInitSigRef.current === sig) return undefined;

    // 已有字段则不再初始化（防止重复写入 / 覆盖已有布局）
    try {
      const sd = resolveSheetData(layoutDataRef.current);
      const cellData = sd?.cellData;
      if (cellData) {
        let hasField = false;
        Object.keys(cellData).some((rk) => {
          const row = cellData[rk];
          if (!row || typeof row !== 'object') return false;
          return Object.keys(row).some((ck) => {
            const meta = row[ck]?.fieldMeta;
            if (meta && meta.cellType !== 'detailTableMarker') {
              hasField = true;
              return true;
            }
            return false;
          });
        });
        if (hasField) {
          console.log('[AutoInitFields] 已有字段，跳过初始化', layoutDataRef.current);
          autoInitSigRef.current = sig;
          return undefined;
        }
      }
    } catch (e) {
      console.warn('[AutoInitFields] 检查已有布局失败，按空布局处理:', e);
    }

    autoInitSigRef.current = sig;
    autoInitStartedRef.current = true;
    (window as any).__autoInitFieldsActive = true;

    // 既有规范 风格：首行合并显示模板标题，18pt 居中，无边框
    console.log('[AutoInitFields] title config =', autoInitConfig?.title);
    if (autoInitConfig?.title) {
      autoInitTimersRef.current.push(
        window.setTimeout(() => {
          try {
            const sheet: any = sheetRef.current;
            sheet?.getRange?.(0, 0)?.setValue?.(autoInitConfig.title);
            const titleRange = sheet?.getRange?.(0, 0, 1, columns);
            try { titleRange?.breakApart?.(); } catch { /* 无既有合并时忽略 */ }
            titleRange?.merge?.();
            titleRange?.setFontSize?.(18);
            titleRange?.setHorizontalAlignment?.('center');
            titleRange?.setFontColor?.('#374d58');
          } catch (e) {
            console.warn('[AutoInitFields] 写入模板标题失败:', e);
          }
        }, 60),
      );
    }

    let idx = 0;
    const timer = window.setInterval(() => {
      if (idx >= defs.length) {
        window.clearInterval(timer);
        (window as any).__autoInitFieldsActive = false;
        return;
      }
      const f = defs[idx];
      const attr = fieldAttrs[keyOf(f)] || {};
      const row = Math.floor(idx / 2) + 1;
      const labelCol = idx % 2 === 0 ? 0 : 2;
      const fieldCol = labelCol + 1;
      const editable = attr.editable !== false;
      const required = !!attr.required;
      const noManual = !!attr.noManual;
      const fieldAttr = required ? 3 : noManual ? 2 : editable ? 2 : 1;
      // 明细表字段在主画布只落「明细表标记」，且排在最后；不再单独放标签/字段格
      const dt = dtOf(f);
      if (dt > 0 && !isDetailCanvas) {
        autoInitTimersRef.current.push(
          window.setTimeout(() => {
            insertDetailMarker(dt, undefined, row, 0);
            const markerData = saveLayoutData();
            if (markerData) onLayoutChange(markerData);
          }, 60),
        );
        idx += 1;
        return;
      }
      // label（A列）
      (window as any).__pendingField = null;
      handleFieldDrop(
        {
          ...f,
          type: 'formLabel',
          id: f.id || f.fieldName || 'field',
          fieldName: `${f.fieldName || 'field'}_label`,
          fieldLabel: f.fieldLabel || f.fieldName || '字段标签',
        },
        row,
        labelCol,
      );
      // 样式效果：标签格按所选模板主色调铺浅色底纹
      if (autoInitConfig?.styleColor) {
        autoInitTimersRef.current.push(
          window.setTimeout(() => {
            try {
              const sheet: any = sheetRef.current;
              const labelBg = autoInitConfig.styleLabelBg || lightenHexForInit(autoInitConfig.styleColor);
              sheet?.getRange?.(row, labelCol, 1, 1)?.setBackground?.(labelBg);
            } catch (e) {
              console.warn('[AutoInitFields] 应用样式底纹失败:', e);
            }
          }, 150),
        );
      }
      // field（B列），错开一点避免 window.__pendingField 互相覆盖
      autoInitTimersRef.current.push(
        window.setTimeout(() => {
          (window as any).__pendingField = null;
          handleFieldDrop(
            {
              ...f,
              type: 'formField',
              detailTable: dt,
              fieldAttr,
              required,
              readonly: !required && !editable && !noManual,
              onlyShow: noManual && !required,
            },
            row,
            fieldCol,
          );
          // 独占一行：字段格向右合并到行尾
          if (attr.fullRow && columns > fieldCol + 1) {
            autoInitTimersRef.current.push(
              window.setTimeout(() => {
                try {
                  const sheet: any = sheetRef.current;
                  sheet?.getRange?.(row, fieldCol, 1, columns - fieldCol)?.merge?.({ defaultMerge: true });
                  const merged = saveLayoutData();
                  if (merged) onLayoutChange(merged);
                } catch (e) {
                  console.warn('[AutoInitFields] 合并独占行失败:', e);
                }
              }, 220),
            );
          }
        }, 120),
      );
      idx += 1;
    }, 280);
    autoInitTimersRef.current.push(timer);
  }, [initialized, workbook, autoInitFields, autoInitConfig, formId, handleFieldDrop, insertDetailMarker]);

  // 仅在组件真正卸载时取消尚未执行的初始化定时器，避免 effect 重跑误伤
  useEffect(
    () => () => {
      autoInitTimersRef.current.forEach((t) => {
        window.clearTimeout(t);
        window.clearInterval(t);
      });
      (window as any).__autoInitFieldsActive = false;
    },
    [],
  );

  // ──────────────────────────────────────
  // 获取鼠标位置对应的单元格坐标
  //
  // 首选 FWorksheet.hitTest()：内部走 skeleton.getCellByOffset()，是 Univer 自己
  // 判定「点到了哪一格」的同一套逻辑，已正确处理滚动、缩放、表头偏移、合并单元格，
  // 是「像素 → 单元格」唯一可靠的实现，落点与右键必须共用它。
  //
  // 兜底才用「列宽/行高累加」：不含表头偏移、不考虑滚动与缩放（本文件 350 行注释
  // 亦标注该方案"不可靠，仅作兜底"），只在 hitTest 不可用（skeleton 未就绪）时顶替。
  // ──────────────────────────────────────
  const getCellFromMouseEvent = useCallback((clientX: number, clientY: number): { row: number; col: number } => {
    // 用缓存的活动表，避免命令执行回调（handleContextMenuCapture 链路）里再调 getActiveSheet() 触发 redi 循环依赖
    const sheet: any = sheetRef.current;

    // 1) hitTest：最精准，与 Univer 自身点击选区判定同源
    if (sheet && typeof sheet.hitTest === 'function') {
      try {
        const hit = sheet.hitTest(clientX, clientY);
        if (hit && Number.isFinite(hit.row) && Number.isFinite(hit.column) && hit.row >= 0 && hit.column >= 0) {
          console.log('[getCellFromMouseEvent] hitTest:', { row: hit.row, col: hit.column });
          return { row: hit.row, col: hit.column };
        }
      } catch (e) {
        console.warn('[getCellFromMouseEvent] hitTest 失败，降级:', e);
      }
    }

    // 2) 兜底：按列宽/行高累加（精度差）
    const canvasEl = containerRef.current?.querySelector('canvas');
    const canvasRect = canvasEl?.getBoundingClientRect();
    if (!sheet || !canvasRect) {
      console.warn('[getCellFromMouseEvent] sheet 或 canvas 缺失，返回 (0,0)');
      return { row: 0, col: 0 };
    }

    const x = clientX - canvasRect.left;
    const y = clientY - canvasRect.top;

    const DEFAULT_COL_WIDTH = 73;
    const DEFAULT_ROW_HEIGHT = 24;

    // 列：按列宽累加
    let col = 0;
    let accX = 0;
    for (let c = 0; c < 200; c++) {
      let w = typeof sheet.getColumnWidth === 'function' ? sheet.getColumnWidth(c) : 0;
      if (!w || w <= 0) w = DEFAULT_COL_WIDTH;
      accX += w;
      if (x < accX) { col = c; break; }
    }

    // 行：按行高累加
    let row = 0;
    let accY = 0;
    for (let r = 0; r < 1000; r++) {
      let h = typeof sheet.getRowHeight === 'function' ? sheet.getRowHeight(r) : 0;
      if (!h || h <= 0) h = DEFAULT_ROW_HEIGHT;
      accY += h;
      if (y < accY) { row = r; break; }
    }

    console.log('[getCellFromMouseEvent] 累加兜底:', { x: x.toFixed(1), y: y.toFixed(1), row, col });
    return { row: Math.max(0, row), col: Math.max(0, col) };
  }, [workbook]);

  // ──────────────────────────────────────
  // 按像素矩形吸附到「挂了字段元数据的格子」
  //
  // 当索引约定出现偏差（历史数据、或落点/读取用过不同约定）导致按索引查不到元数据时，
  // 用几何位置兜底：取右键那一刻的鼠标点，找 getCellRect 包含该点的字段格。
  // getCellRect 由 Univer Skeleton 计算，已含滚动/缩放/表头偏移（见本文件 349-350 行），
  // 与索引约定无关，因此可稳定命中用户实际看到的那一格。
  // ──────────────────────────────────────
  const findFieldCellByPosition = useCallback((): { row: number; col: number } | null => {
    const pos = rightClickPosRef.current;
    if (!pos) return null;
    const sheet: any = sheetRef.current;
    const canvasEl = containerRef.current?.querySelector('canvas');
    const canvasRect = canvasEl?.getBoundingClientRect();
    if (!sheet || !canvasRect || typeof sheet.getCellRect !== 'function') return null;

    const x = pos.x - canvasRect.left;
    const y = pos.y - canvasRect.top;

    for (const key of Object.keys(cellFieldMetaMap.current)) {
      const [r, c] = key.split('_').map(Number);
      if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
      let rect: any = null;
      try { rect = sheet.getCellRect(r, c); } catch { continue; }
      if (!rect) continue;
      const inside = x >= rect.left && x <= rect.left + rect.width
        && y >= rect.top && y <= rect.top + rect.height;
      if (inside) {
        console.log('[rectSnap] 像素吸附命中字段格:', { key, x: Math.round(x), y: Math.round(y), rect });
        return { row: r, col: c };
      }
    }
    return null;
  }, []);

  // ──────────────────────────────────────
  // 拖放处理（必须放在 handleFieldDrop 之后，否则无法访问）
  // 使用 Facade API (workbook)
  // 参照迁移文档 §5.3 字段绑定
  // ──────────────────────────────────────
  const [{ isOver, canDrop }, dropRef] = useDrop(() => ({
    accept: 'FIELD',
    canDrop: (item, monitor) => {
      console.log('[useDrop][CanDrop] 检查是否可放置', { item });
      return true; // 始终允许放置
    },
    hover: (item, monitor) => {
      // 注意：不能在 hover 中调用 monitor.canDrop()，否则会导致无限递归
      console.log('[useDrop][Hover] 拖拽悬停', { isOver: monitor.isOver() });
    },
    drop: (item: any, monitor) => {
      console.log('[useDrop][Drop] 回调触发', { item, isOver: monitor.isOver(), canDrop: monitor.canDrop() });

      if (monitor.didDrop()) {
        console.log('[useDrop][Drop] 已被子组件处理，跳过');
        return;
      }

      if (!workbook) {
        message.warning('Excel 表格尚未初始化完成，请稍后再试');
        return;
      }

      try {
        let row = 0;
        let col = 0;
        let source = '默认(0,0)';

        // 方案1：使用 hitTest（最精准）
        const clientOffset = monitor.getClientOffset();
        console.log('[useDrop][Drop] clientOffset:', clientOffset);

        if (clientOffset) {
          const { row: r, col: c } = getCellFromMouseEvent(clientOffset.x, clientOffset.y);
          row = r;
          col = c;
          source = `hitTest(${row},${col})`;
          console.log('[useDrop][Drop] 使用 hitTest 结果:', { row, col });
        } else {
          console.warn('[useDrop][Drop] clientOffset 为空，使用默认值');
        }

        console.log(`[useDrop][Drop] 放置来源: ${source}`);
        handleFieldDrop(item, row, col);
      } catch (e) {
        console.error('[useDrop][Drop] 处理放置失败:', e);
        handleFieldDrop(item, 0, 0);
      }
    },
    collect: (monitor) => ({
      isOver: monitor.isOver({ shallow: true }),
      canDrop: monitor.canDrop(),
    }),
  }), [workbook, handleFieldDrop, getCellFromMouseEvent]);

  // ──────────────────────────────────────
  // 初始化 Univer
  // 参照迁移文档 §4.1 工作簿初始化对比
  // 使用递归 RAF 等待 containerRef.current 就绪，避免 ref 未绑定就初始化
  // 关键：通过 import '@univerjs/sheets/facade' 启用 Facade API
  // ──────────────────────────────────────
  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current) {
      return;
    }

    let rafId = 0;
    let stopped = false;

    const attemptInit = () => {
      if (stopped) return;

      // 如果 containerRef.current 尚未绑定，等待下一帧重试
      if (!containerRef.current) {
        rafId = requestAnimationFrame(attemptInit);
        return;
      }

      // containerRef.current 已就绪，开始初始化
      initRef.current = true;

      try {
        // Step 1: 创建 Univer 实例
        console.log('[Univer Init] Step 1: 创建 Univer 实例...');
        let univer: Univer;
        try {
          univer = new Univer({
            locale: LocaleType.ZH_CN,
            locales: {
              [LocaleType.ZH_CN]: mergeLocales(
                DesignZhCN,
                UIZhCN,
                DocsUIZhCN,
                SheetsZhCN,
                SheetsUIZhCN,
                SheetsFormulaUIZhCN,
                SheetsNumfmtUIZhCN,
                SheetsDataValidationZhCN,
              ),
            },
          });
          console.log('[Univer Init] Step 1 OK: Univer 实例创建成功');
        } catch (e) {
          console.error('[Univer Init] Step 1 失败: new Univer() 抛出异常:', e);
          throw e;
        }

        // Step 2: 注册 UniverRenderEnginePlugin
        console.log('[Univer Init] Step 2: 注册 UniverRenderEnginePlugin...');
        try {
          univer.registerPlugin(UniverRenderEnginePlugin);
          console.log('[Univer Init] Step 2 OK');
        } catch (e) {
          console.error('[Univer Init] Step 2 失败: UniverRenderEnginePlugin 注册失败:', e);
          throw e;
        }

        // Step 3: 注册 UniverFormulaEnginePlugin
        console.log('[Univer Init] Step 3: 注册 UniverFormulaEnginePlugin...');
        try {
          univer.registerPlugin(UniverFormulaEnginePlugin);
          console.log('[Univer Init] Step 3 OK');
        } catch (e) {
          console.error('[Univer Init] Step 3 失败: UniverFormulaEnginePlugin 注册失败:', e);
          throw e;
        }

        // Step 4: 注册 UniverUIPlugin（依赖前两个插件）
        console.log('[Univer Init] Step 4: 注册 UniverUIPlugin...');
        try {
          ensureUniverPopupRoot();
          univer.registerPlugin(UniverUIPlugin, {
            container: containerRef.current,
            popupRootId: UNIVER_POPUP_ROOT_ID,
          });
          console.log('[Univer Init] Step 4 OK');
        } catch (e) {
          console.error('[Univer Init] Step 4 失败: UniverUIPlugin 注册失败:', e);
          throw e;
        }

        // Step 5: 注册 UniverDocsPlugin
        console.log('[Univer Init] Step 5: 注册 UniverDocsPlugin...');
        try {
          univer.registerPlugin(UniverDocsPlugin);
          console.log('[Univer Init] Step 5 OK');
        } catch (e) {
          console.error('[Univer Init] Step 5 失败: UniverDocsPlugin 注册失败:', e);
          throw e;
        }

        // Step 6: 注册 UniverDocsUIPlugin
        console.log('[Univer Init] Step 6: 注册 UniverDocsUIPlugin...');
        try {
          univer.registerPlugin(UniverDocsUIPlugin);
          console.log('[Univer Init] Step 6 OK');
        } catch (e) {
          console.error('[Univer Init] Step 6 失败: UniverDocsUIPlugin 注册失败:', e);
          throw e;
        }

        // Step 7: 注册 UniverSheetsPlugin
        console.log('[Univer Init] Step 7: 注册 UniverSheetsPlugin...');
        try {
          univer.registerPlugin(UniverSheetsPlugin);
          console.log('[Univer Init] Step 7 OK');
        } catch (e) {
          console.error('[Univer Init] Step 7 失败: UniverSheetsPlugin 注册失败:', e);
          throw e;
        }

        // Step 8: 注册 UniverSheetsUIPlugin
        // 隐藏底部 sheet bar 的「新增工作表」(+) 按钮：表单布局的 sheet 由设计器统一建模
        // （主画布 / 明细子画布 / 标签页子画布），不允许用户在画布上自行新增 sheet。
        // 其余 footer 子项（sheetBar 切换、统计栏、缩放）保持默认显示。
        console.log('[Univer Init] Step 8: 注册 UniverSheetsUIPlugin...');
        try {
          univer.registerPlugin(UniverSheetsUIPlugin, {
            footer: {
              addSheetButtonConfig: { show: false },
            },
          });
          console.log('[Univer Init] Step 8 OK');
        } catch (e) {
          console.error('[Univer Init] Step 8 失败: UniverSheetsUIPlugin 注册失败:', e);
          throw e;
        }

        // Step 9: 注册 UniverSheetsFormulaPlugin
        console.log('[Univer Init] Step 9: 注册 UniverSheetsFormulaPlugin...');
        try {
          univer.registerPlugin(UniverSheetsFormulaPlugin);
          console.log('[Univer Init] Step 9 OK');
        } catch (e) {
          console.error('[Univer Init] Step 9 失败: UniverSheetsFormulaPlugin 注册失败:', e);
          throw e;
        }

        // Step 10: 注册 UniverSheetsFormulaUIPlugin
        console.log('[Univer Init] Step 10: 注册 UniverSheetsFormulaUIPlugin...');
        try {
          univer.registerPlugin(UniverSheetsFormulaUIPlugin);
          console.log('[Univer Init] Step 10 OK');
        } catch (e) {
          console.error('[Univer Init] Step 10 失败: UniverSheetsFormulaUIPlugin 注册失败:', e);
          throw e;
        }

        // Step 11: 注册 UniverSheetsNumfmtPlugin
        console.log('[Univer Init] Step 11: 注册 UniverSheetsNumfmtPlugin...');
        try {
          univer.registerPlugin(UniverSheetsNumfmtPlugin);
          console.log('[Univer Init] Step 11 OK');
        } catch (e) {
          console.error('[Univer Init] Step 11 失败: UniverSheetsNumfmtPlugin 注册失败:', e);
          throw e;
        }

        // Step 12: 注册 UniverSheetsNumfmtUIPlugin
        console.log('[Univer Init] Step 12: 注册 UniverSheetsNumfmtUIPlugin...');
        try {
          univer.registerPlugin(UniverSheetsNumfmtUIPlugin);
          console.log('[Univer Init] Step 12 OK');
        } catch (e) {
          console.error('[Univer Init] Step 12 失败: UniverSheetsNumfmtUIPlugin 注册失败:', e);
          throw e;
        }

        // Step 13: 注册 UniverSheetsDataValidationPlugin
        console.log('[Univer Init] Step 13: 注册 UniverSheetsDataValidationPlugin...');
        try {
          univer.registerPlugin(UniverSheetsDataValidationPlugin);
          console.log('[Univer Init] Step 13 OK');
        } catch (e) {
          console.error('[Univer Init] Step 13 失败: UniverSheetsDataValidationPlugin 注册失败:', e);
          throw e;
        }

        // Step 14: 创建 FUniver 外观 API 包装实例，然后创建工作簿
        // 关键：FUniver 是外观 API 的入口，需要通过 FUniver.newAPI(univer) 创建
        console.log('[Univer Init] Step 14: 创建 FUniver 外观 API 实例...');
        let fUniver: any;
        let fWorkbook: any;
        try {
          // 使用 FUniver.newAPI() 创建外观 API 包装实例
          // 参数可以是 Univer 实例或 Injector 实例
          // 注意：由于本地 univer 源码与 node_modules 版本类型不匹配，需要使用类型断言
          fUniver = FUniver.newAPI(univer as any);
          console.log('[Univer Init] Step 14a OK: FUniver 实例创建成功');

          // 使用 FUniver 的 createWorkbook 方法创建 FWorkbook
          // 返回 FWorkbook (Facade)，其 getActiveSheet() 返回 FWorksheet
          // FWorksheet.getRange() 返回 FRange，有 setValue/setNote/setStyle 方法
          fWorkbook = fUniver.createWorkbook({
            id: 'wb-' + (formId || sheetName) + '-' + Date.now(),
            name: sheetName,
            sheetOrder: ['sheet1'],
            sheets: {
              sheet1: {
                id: 'sheet1',
                name: sheetName,
                rowCount: 100,
                columnCount: 26,
                cellData: {},
                rowData: {
                  0: { h: 30 },
                },
                columnData: Object.fromEntries(
                  Object.entries(EXCEL_PREVIEW_TOKENS.columnWidth.byIndex).map(([c, w]) => [c, { w }]),
                ),
              },
            },
          });
          console.log('[Univer Init] Step 14b OK: FWorkbook 创建成功');
        } catch (e) {
          console.error('[Univer Init] Step 14 失败:', e);
          throw e;
        }

        // 保存 Facade 引用
        workbookRef.current = fWorkbook;
        univerRef.current = univer;
        fUniverRef.current = fUniver;
        setWorkbook(fWorkbook); // fWorkbook 是 FWorkbook (Facade)
        setInitialized(true);
        setInitError('');

        // 暴露 FUniver 实例到 window 桥接，供 ExcelDesign 订阅 Event.Drop 等事件
        // 确保外部组件能通过 window.__univerFAPI 访问 FUniver Facade API
        (window as any).__univerFAPI = fUniver;
        console.log('[Univer Init] ✅ FUniver 实例已暴露到 window.__univerFAPI');

        // 暴露 IMenuManagerService：自定义 ribbon 页签需要设置自身的 order / title，
        // 而 Facade 的 createMenu().appendTo() 只能挂菜单项、无法设置页签属性，
        // 故把菜单管理服务一并桥接出去（ribbonRegistry 用它 mergeMenu 建页签）。
        try {
          const inj = (univer as any).__getInjector?.();
          (window as any).__univerMenuManager = inj?.get?.(IMenuManagerService) || null;
          // ComponentManager：原生 ribbon 菜单项的 icon 必须是注册在 ComponentManager 里的
          // 字符串 key（渲染层 componentManager.get(icon) 取组件）。ribbonRegistry 用它注册 antd 图标。
          (window as any).__univerComponentManager = inj?.get?.(ComponentManager) || null;
          // IRibbonService：设置默认激活的 ribbon 页签（默认打开「格式」页签）
          (window as any).__univerRibbonService = inj?.get?.(IRibbonService) || null;
          // ICommandService：自定义 ribbon 菜单项需要注册命令（commandId → action 回调）。
          // Facade 的 createMenu 内部用的 menu manager / commandService 实例与运行时不一致，
          // 故这里直接暴露真实实例，ribbonRegistry 用它注册命令 + 合并菜单结构。
          (window as any).__univerCommandService = inj?.get?.(ICommandService) || null;
          // LocaleService：菜单管理服务不可用时的兜底——把页签 key 直接注册为 locale，
          // 使 ClassicMenu 的 localeService.t(group.key) 能拿到中文标题。
          (window as any).__univerLocaleService = inj?.get?.(LocaleService) || null;
          // ISheetClipboardService：注册字段剪贴板钩子（拦截复制粘贴 / 剪切元数据跟随）
          clipboardServiceRef.current = inj?.get?.(ISheetClipboardService) || null;
          (window as any).__univerClipboardService = clipboardServiceRef.current;
          } catch (e) {
            console.warn('[Univer Init] 暴露 MenuManagerService 失败:', e);
          }

          // 激活实例栈与「本实例自定义 ribbon」注册移到下方 workbook 就绪的 useEffect 中执行：
          // 那里才能访问网格 API 局部对象 univerExcelGridApi（在此处引用会跨作用域 ReferenceError，
          // 且会被 init 的 try/catch 吞掉，表现为子画布始终没有自定义 ribbon）。

        // 获取活动工作表（FWorksheet）
        const sheet = fWorkbook.getActiveSheet();
        sheetRef.current = sheet;

        // 调试：检查 sheet 对象是否有 hitTest 方法
        console.log('[Univer Init] Sheet 类型:', sheet?.constructor?.name);
        console.log('[Univer Init] Sheet.hitTest 类型:', typeof sheet?.hitTest);
        if (sheet) {
          const allMethods = Object.getOwnPropertyNames(Object.getPrototypeOf(sheet));
          console.log('[Univer Init] Sheet 所有方法:', allMethods.filter(m => !m.startsWith('_')));
        }

        // 参照迁移文档 §7.2 事件绑定
        // 添加值变化事件（使用 FWorkbook）
        // 当单元格内容变更时触发，包括：手动编辑、拖拽移动（MoveRangeCommand）等
        let changeTimer: any = null;
        let valueChangeDisposer: (() => void) | undefined;

        // 防抖自动保存布局（拖拽/删除字段后调用），延迟等待操作完全结束
        const scheduleAutoSave = () => {
          if (changeTimer) clearTimeout(changeTimer);
          changeTimer = setTimeout(() => {
            const data = saveLayoutData();
            if (data) {
              console.log('[CellChange] 自动保存布局数据');
              onLayoutChange(data);
              // 一次防抖窗口内的所有编辑视为一次「右侧操作完成」，只通知左侧预览刷新一次
              window.dispatchEvent(new CustomEvent('excel-designer-operation-complete', {
                detail: { source: 'canvasAutoSave' },
              }));
            }
          }, 500);
        };

        try {
          // 注意：Facade 没有 onCellValueChange，需通过命令事件监听单元格值变更
          // 命令 id 为 'sheet.mutation.set-range-values'
          // params: { unitId, subUnitId, cellValue: { [row]: { [col]: { v } } } }
          valueChangeDisposer = fWorkbook.onCommandExecuted?.((command: any) => {
            // 整行/整列 插入或删除：结构性变更，需重排元数据坐标（删除还会释放被删字段供重拖）
            const cmdId = command?.id;
            // 同步置位：结构性命令紧随的 set-range-values 需据此判定「平移中」，不可延迟
            // （复位不在这里做——若在同步段排队，FIFO 会让复位先于 set-range-values 的处理执行，
            //   导致平移产生的空格被误判为"清空字段"而删字段；复位改在下方结构性分支末尾）
            const isRowColCmd = !!cmdId && isRowColStructuralCommand(cmdId);
            if (isRowColCmd) {
              isStructuralRef.current = true;
            }
            // ★ 守卫标志必须「同步快照」：下方处理体被延迟到 setTimeout 才执行，而
            // isLoadingRef / isPlacingFieldRef / isRestoringRef 会在 loadLayoutData 的 finally
            // （或放置、回滚结束时）先一步复位。若在延迟体里现取这些标志，就会把「程序自身的
            // 批量写入」误判为用户修改 → 自动保存 → layoutData 回流 → 触发重载 → 重载又写入……
            // 形成死循环（表现：反复弹出「布局数据加载成功」；并因快照反复重建 cellFieldMetaMap，
            // 导致增删行/列后字段面板灰变黑、字段属性（只读/可编辑/必填）不生效）。
            const skipByGuardAtFireTime =
              isPlacingFieldRef.current || isRestoringRef.current || isLoadingRef.current || isStructuralRef.current;
            // 命令执行期间调用 facade（getActiveSheet/getRange/getSelection）会触发 redi 循环依赖，
            // 故整段处理延迟到命令执行结束后执行（onCommandExecuted 在命令执行中同步触发）
            setTimeout(() => {
            // 行列结构性变更（删/插/移除 行/列）：重排元数据坐标、释放被删字段。
            // 不写死精确 id：Univer 不同版本可能是 remove-row / remove-rows / delete-row 等，
            // 一旦漏匹配，cellFieldMetaMap 不平移 → 明细表标记被平移成「孤儿普通文本」反复出现。
            if (cmdId && isRowColStructuralCommand(cmdId)) {
              handleRowColStructural(cmdId, command?.params);
              // 复位排在此处：结构性命令的 onCommandExecuted 先于紧随的 set-range-values 入队，
              // 这里再排队可确保复位发生在所有 set-range-values（平移）处理之后
              setTimeout(() => { isStructuralRef.current = false; }, 0);
              return;
            }
            // 拖拽移动单元格：按位移重排元数据坐标，避免源坐标变空被守护定时器当成清空而误删字段
            if (cmdId === 'sheet.command.move-range') {
              handleMoveRange(command?.params?.fromRange, command?.params?.toRange);
              return;
            }
            // 删除内容（Ctrl+A + Delete / 右键「清除内容」等走此命令，内部通常再派发 set-range-values）。
            // 无论 set-range-values 是否枚举到字段格，这里都按「清除范围覆盖到的字段」直接整字段移除，
            // 确保右键/快捷键删除后字段面板（usedFieldKeys）立即由灰变黑、字段可重新拖入。
            if (cmdId === 'sheet.command.auto-clear-content') {
              const clearRange = command?.params?.clearRange || command?.params?.range;
              if (clearRange) {
                // 原生 auto-clear-content 只描述范围，不清我们的公式/样式 Map。
                // 先按范围清干净，避免公式格、用户样式在保存后复活。
                const inClearRange = (r: number, c: number) =>
                  r >= (clearRange.startRow ?? 0) && r <= (clearRange.endRow ?? r) &&
                  c >= (clearRange.startColumn ?? 0) && c <= (clearRange.endColumn ?? c);
                // ★ 只清「真的已被清空」的格：auto-clear-content 有时会在字段显示值写入过程中
                //   被误触发，若不加值判断会把刚保存的公式配置一起删掉（表现为（fx）消失）。
                const matrix = sheetRef.current?._worksheet?.getCellMatrix?.();
                const isReallyEmpty = (r: number, c: number): boolean => {
                  const cell = matrix?.getValue?.(r, c);
                  if (cell?.f) return false;
                  const v = readCellValueFast(sheetRef.current, r, c);
                  return v === null || v === undefined || v === '';
                };
                [...Object.keys(formulaCfgMapRef.current), ...Object.keys(styleSourceRef.current)]
                  .forEach((key) => {
                    const [r, c] = key.split('_').map(Number);
                    if (!Number.isNaN(r) && !Number.isNaN(c) && inClearRange(r, c) && isReallyEmpty(r, c)) {
                      // 字段格的公式配置交给 set-range-values 的清空分支处理：
                      // setValue 写入字段显示值时也会触发 auto-clear-content，不能在这里误删
                      if (cellFieldMetaMap.current[key]) return;
                      clearCustomCellState(r, c);
                    }
                  });
                Array.from(userStyledCellsRef.current).forEach((key) => {
                  const [r, c] = String(key).split('_').map(Number);
                  if (!Number.isNaN(r) && !Number.isNaN(c) && inClearRange(r, c) && isReallyEmpty(r, c)) {
                    if (cellFieldMetaMap.current[String(key)]) return;
                    clearCustomCellState(r, c);
                  }
                });
              }
              if (clearRange && Object.keys(cellFieldMetaMap.current).length > 0) {
                const inRange = (r: number, c: number) =>
                  r >= (clearRange.startRow ?? 0) && r <= (clearRange.endRow ?? r) &&
                  c >= (clearRange.startColumn ?? 0) && c <= (clearRange.endColumn ?? c);
                const allCovered = Object.entries(cellFieldMetaMap.current).every(([key, meta]) => {
                  if (!meta) return false;
                  const [r, c] = key.split('_').map(Number);
                  return inRange(r, c);
                });
                if (allCovered) {
                  console.log('[ClearContent] 清除范围覆盖全部字段，整表移除');
                  removeAllFieldsFromMap();
                  scheduleAutoSave();
                } else {
                  // 局部删除：清除范围命中的每一格 → **只移除该格**（保留同字段的标签格）。
                  // 「清空单元格」的语义是只影响被清的那一格；标签是表格式样里的独立文本，
                  // 不应因清空字段格而被连带删除（否则标签凭空消失、用户预期落空）。
                  let hit = 0;
                  Object.entries(cellFieldMetaMap.current).forEach(([key, meta]) => {
                    if (!meta) return;
                    const [r, c] = key.split('_').map(Number);
                    if (!inRange(r, c)) return;
                    hit += 1;
                    removeSingleCellMeta(key, meta);
                  });
                  console.log('[ClearContent] 清除范围命中单元格数 =', hit);
                  notifyFieldsChanged();
                }
              }
              return;
            }
            if (cmdId !== 'sheet.mutation.set-range-values') return;

            const params = command.params || {};
            const cellValue = params.cellValue;
            if (!cellValue) return;

            // 仅处理当前活动工作表，避免跨表误判
            const activeSheetId = sheetRef.current?.getSheetId?.();
            if (params.subUnitId && activeSheetId && params.subUnitId !== activeSheetId) return;

            // 程序自身的批量写入（放置字段/加载布局/回滚）不参与保护与自动保存。
            // ★ 用命令触发时刻的同步快照判定：延迟体执行时这些标志往往已被复位，
            //   现取会把程序自身写入当成用户修改，进而触发「保存→回流→重载」死循环。
            if (skipByGuardAtFireTime) return;

            // 两阶段处理：先收集「被清字段格 / 被清标签格 / 被篡改格」，再决定批量整移除还是逐格处理
            // 这样整表清空（Ctrl+A + Delete）可一次性移除全部字段，避免逐格循环 2600+ 次且反复 saveLayoutData
            let clearedFieldCells: Array<{ row: number; col: number; meta: FieldMeta }> = [];
            let clearedLabelKeys: string[] = [];
            const tamperedCells: Array<{ row: number; col: number; meta: FieldMeta }> = [];

            Object.entries(cellValue).forEach(([rowKey, rowData]: [string, any]) => {
              const row = Number(rowKey);
              if (Number.isNaN(row) || !rowData) return;

              Object.entries(rowData).forEach(([colKey, cellData]: [string, any]) => {
                const col = Number(colKey);
                if (Number.isNaN(col)) return;

                const cellKey = `${row}_${col}`;
                const newValue = cellData?.v;
                const meta = cellFieldMetaMap.current[cellKey];

                // 撤销/重做恢复：单元格被重新写入字段占位符（或标签文字）、但内存 Map 已无该字段元数据
                // （此前被整字段移除过）→ 从暂存里按显示值原样恢复并重新登记，使字段面板重新置灰。
                if (!meta) {
                  if (newValue !== null && newValue !== undefined && String(newValue) !== '') {
                    const restored = findStashedMetaByValue(String(newValue));
                    if (restored) {
                      console.log(`[UndoRestore] 撤销恢复字段 (${row}, ${col})，重新登记元数据 fieldId=${String((restored as any).fieldId)}_${(restored as any).cellType}`);
                      // 标记为程序自身写入，避免嵌套的 set-range-values 触发「防篡改回滚 / 自动保存」
                      isRestoringRef.current = true;
                      try {
                        const restoreSheet = sheetRef.current;
                        if (restoreSheet) setCellField(fWorkbook, restoreSheet, row, col, restored as FieldMeta);
                      } catch (e) {
                        console.warn('[UndoRestore] 重新登记字段失败:', e);
                      } finally {
                        setTimeout(() => { isRestoringRef.current = false; }, 0);
                      }
                      // 清除墓碑，避免守护定时器 / prune 再次移除；并广播 + 保存，使面板立即置灰
                      removedFieldKeysRef.current.delete(`${String((restored as any).fieldId)}_${(restored as any).cellType}`);
                      delete removedFieldMetaRef.current[`${String((restored as any).fieldId)}_${(restored as any).cellType}`];
                      notifyFieldsChanged();
                      scheduleAutoSave();
                      return;
                    }
                  }
                  return;
                }

                // 清空：字段占位符格 / 标签格 → 统一待整字段移除（两格一起释放，避免残留）
                if (newValue === null || newValue === undefined || newValue === '') {
                  if (isStructuralRef.current) return; // 结构性平移中：格暂空是合法的（内容已移走），不移除字段
                  // 原生清除只会清 Univer 值；公式配置/样式标记必须同步清，否则保存后内容复活
                  clearCustomCellState(row, col);
                  if ((meta as any).cellType === 'field') clearedFieldCells.push({ row, col, meta });
                  else clearedLabelKeys.push(cellKey);
                  return;
                }

                // 保护数据绑定字段与明细表标记：二者均由设计器管理，手动改字会被自动还原；
                // 仅标签允许自由修改文字（标签名可自定义）。
                if (meta.cellType !== 'field' && meta.cellType !== 'detailTableMarker') return;

                // 字段单元格由设计器管理：被改成其他内容则记录，稍后统一还原
                if (!isCellValueMatchMeta(newValue, meta)) {
                  // 结构性操作进行中：内容正在被 Univer 平移，跳过防篡改还原，避免把被平移过来的
                  // 其它字段覆盖掉（交给 reconcile 自愈把 meta 搬回正确坐标）。
                  if (isStructuralRef.current) return;
                  // 当前值其实是「别的字段」占位符时，只有在能确认那个字段已绑定在
                  // 其它坐标（真正的坐标漂移）才放行，交给 reconcile 把 meta 搬回正确坐标；
                  // 否则就是用户把字段格改成了另一个 ${...}，必须还原，
                  // 否则保存时会被 pendingRehome 原样入库、原字段绑定还会被搬走。
                  const newName = extractFieldNameFromDisplay(newValue);
                  const metaName = String((meta as any).fieldName ?? '');
                  const isRealDrift =
                    !!newName && newName !== metaName &&
                    Object.entries(cellFieldMetaMap.current).some(([k, m]: [string, any]) =>
                      k !== cellKey && m?.cellType === 'field' && String(m?.fieldName ?? '') === newName);
                  if (isRealDrift) return;
                  console.log(`[CellChange] 单元格 (${row}, ${col}) 为设计器字段单元格，禁止手动修改，将自动还原`);
                  tamperedCells.push({ row, col, meta });
                }
              });
            });

            // 统一还原被篡改的单元格（放在循环外，避免回滚触发的递归）
            if (tamperedCells.length > 0) {
              isRestoringRef.current = true;
              try {
                const restoreSheet = sheetRef.current;
                tamperedCells.forEach(({ row, col, meta }) => {
                  restoreSheet?.getRange?.(row, col)?.setValue?.(getCellDisplayValue(meta));
                });
              } catch (restoreErr) {
                console.warn('[CellChange] 还原字段单元格失败:', restoreErr);
              }
              message.warning('该单元格由设计器管理，不可手动修改；如需移除请清空单元格');
              // 异步复位标志，确保还原操作引发的命令事件已被处理
              setTimeout(() => { isRestoringRef.current = false; }, 0);
              return; // 内容被篡改，不触发保存
            }

            // 内容保全：被清空格可能是「结构性平移」导致旧坐标变空（内容已移到新坐标），
            // 此时占位符仍在表中，不应移除字段（否则 Excel 字段丢失 + 面板灰变黑）。
            // 仅当字段占位符在整表中确已消失才移除；否则视为平移，交给 reconcile 自愈。
            if (clearedFieldCells.length > 0 || clearedLabelKeys.length > 0) {
              const chkSheet = sheetRef.current;
              if (chkSheet) {
                const fIdx = buildFieldIndex(chkSheet, 400, 120);
                clearedFieldCells = clearedFieldCells.filter(({ meta }) => {
                  const nm = String((meta as any).fieldName ?? '');
                  if (!nm) return true; // 无名 → 移除
                  let f = fIdx[nm] || scanForFieldCell(chkSheet, nm, 1500, 400);
                  return !f; // 占位符还在 → 保留（平移）；不在 → 移除
                });
                clearedLabelKeys = clearedLabelKeys.filter((key) => {
                  const lm: any = cellFieldMetaMap.current[key];
                  if (!lm) return true;
                  const nm = String(lm.fieldName ?? '');
                  if (!nm) return true;
                  let f = fIdx[nm] || scanForFieldCell(chkSheet, nm, 1500, 400);
                  if (!f) return true; // 占位符消失 → 移除整字段
                  // ★ 判断「占位符是否仍在原坐标」不能再用「标签右侧一格」的相邻假设：
                  //   标签允许与字段分开拖到不相邻位置（标签可自由摆放），此时 f.c !== lc+1 恒成立，
                  //   会被误判成「内容被结构性平移」而保留 → 清空标签后字段面板灰不变黑、字段无法重拖。
                  //   正确判据：占位符真实坐标上仍挂着本字段自己的 field meta（= 未发生平移）→ 是用户主动清空标签。
                  const fk = `${f.r}_${f.c}`;
                  const metaAtF: any = cellFieldMetaMap.current[fk];
                  if (metaAtF && String(metaAtF.fieldName ?? '') === nm) return true;
                  const [lr, lc] = key.split('_').map(Number);
                  // 兼容经典相邻布局（meta 坐标尚未落到占位符上时的兜底）
                  if (f.r === lr && f.c === lc + 1) return true;
                  return false; // 占位符确被结构性平移到别处 → 保留，交给 reconcile
                });
              }
            }

            const totalFieldCells = Object.values(cellFieldMetaMap.current).filter((m) => (m as any)?.cellType === 'field').length;
            // 标签格数量：用于「整表清空」的严格判定（见下方说明）
            const totalLabelCells = Object.values(cellFieldMetaMap.current).filter((m) => (m as any)?.cellType === 'label').length;

            // 整表清空（Ctrl+A + Delete 等）：所有字段格**与所有标签格**都被清空 → 一次性移除全部字段，高效且可靠
            //
            // ★ 判定必须同时覆盖「标签格」：早期只比字段格数量，于是「表里恰好只有一个字段」时，
            //   删掉那一个字段格就被误判成整表清空 → removeAllFieldsFromMap 把标签格元数据也清了，
            //   表现为「Delete 删除字段后，旁边的标签也没了（且刷新后彻底消失）」。
            if (
              totalFieldCells > 0 && clearedFieldCells.length === totalFieldCells &&
              (totalLabelCells === 0 || clearedLabelKeys.length === totalLabelCells)
            ) {
              console.log('[CellChange] 检测到整表清空，移除全部字段');
              removeAllFieldsFromMap();
              // 立即同步一次：onLayoutChange 是在 saveLayoutData 内部触发的，
              // 若只走 500ms 防抖，面板 usedFieldKeys 要等防抖后才刷新（表现为"清空后面板不刷新"）。
              // 延迟到命令执行结束后保存：本分支在 onCommandExecuted(set-range-values) 中触发，命令执行期间 sheet.getRange 会成环
              setTimeout(() => { try { saveLayoutData(); } catch (e) { console.warn('[CellChange] 同步布局失败:', e); } }, 0);
              scheduleAutoSave();
              return;
            }

            // 局部清空：**只移除被清的那一格**（字段格清空 → 保留标签；标签格清空 → 保留字段占位符）
            clearedFieldCells.forEach(({ row, col, meta }) => {
              console.log(`[CellChange] 字段占位符 (${row}, ${col}) 已删除，移除该格（保留标签格）`);
              removeSingleCellMeta(`${row}_${col}`, meta);
              // 清除「字段属性」底色：Univer 的 clear-content 只清值、不清样式（cellValue 里没有 s），
              // 不清会残留灰底(只读)/红底(必填)，看起来像字段还在。标签格不清（其字体色可能是用户自定义）。
              try {
                const rg = sheetRef.current?.getRange?.(row, col);
                rg?.setBackgroundColor?.('');
                rg?.setFontColor?.('');
              } catch { /* 忽略单格样式清理失败 */ }
            });
            clearedLabelKeys.forEach((key) => {
              const lm: any = cellFieldMetaMap.current[key];
              if (!lm) return;
              console.log(`[CellChange] 标签格 (${key}) 已清空，移除该格（保留字段格）`);
              removeSingleCellMeta(key, lm);
            });
            if (clearedFieldCells.length > 0 || clearedLabelKeys.length > 0) notifyFieldsChanged();

            if (clearedFieldCells.length > 0 || clearedLabelKeys.length > 0) scheduleAutoSave();
            }, 0);
          });
        } catch (e) {
          console.warn('[Univer Init] 添加值变化事件失败:', e);
        }

        // ── 防篡改兜底：定时校验受保护的单元格 ──
        // 说明：Univer Facade 事件覆盖不全（编辑单元格可能不走 SetRangeValuesMutation），
        // 因此不依赖事件，改为定期扫描：只要字段/标签单元格的值不符合预期就还原。
        const guardTimer: any = setInterval(() => {
          if (isPlacingFieldRef.current || isRestoringRef.current || isLoadingRef.current || isStructuralRef.current) return;

          // 实例可能在 HMR/卸载后被销毁，此时 getActiveSheet() 会抛
          // InjectorAlreadyDisposedError。静默跳过本次扫描，不打错误日志（否则开发期告警刷屏）。
          let guardSheet: any;
          try {
            guardSheet = sheetRef.current;
          } catch (disposedErr) {
            return;
          }
          if (!guardSheet) return;

          const keys = Object.keys(cellFieldMetaMap.current);
          if (keys.length === 0) {
            // Map 已空（整表清空 / 所有字段被删）也要广播一次空集合，
            // 否则面板会一直停留在上一轮的置灰状态。
            notifyFieldsChanged();
            return;
          }

          // 轻量预检：仅检查 meta 所在格，判断是否需要全表扫描自愈（避免每 800ms 全表扫描）。
          // 命中「格已空」或「字段格值不匹配」才进入 reconcile（内容驱动自愈）。
          let needReconcile = false;
          for (const key of keys) {
            const [rowStr, colStr] = key.split('_');
            const row = Number(rowStr), col = Number(colStr);
            if (Number.isNaN(row) || Number.isNaN(col)) continue;
            const meta = cellFieldMetaMap.current[key];
            if (!meta) continue;
            let current: any;
            try { current = guardSheet.getRange?.(row, col)?.getValue?.(); } catch { continue; }
            if (current === null || current === undefined || current === '') {
              needReconcile = true; break; // 格空了：可能是被平移走(需搬回)或真删除(需移除)，交 reconcile 判定
            }
            if (meta.cellType === 'field' && !isCellValueMatchMeta(current, meta)) {
              needReconcile = true; break;
            }
          }

          if (needReconcile) {
            // ★ 内容驱动自愈（关键修复）：把错位 meta 搬回字段真实坐标 / 真删除才移除 / 手动改文本才还原，
            // 绝不把别的字段内容覆盖掉。这解决了「插入/删除行列后字段被覆盖、多出」的问题——
            // 之前是检测到值不匹配就直接 setValue 写回期望值，会覆盖掉被平移过来的其它字段。
            const changed = reconcileMetaWithContent(guardSheet);
            if (changed) {
              notifyFieldsChanged();
              scheduleAutoSave();
            }
          } else {
            // 无错位：仍每轮广播，保证面板置灰与内存 Map 最终一致
            notifyFieldsChanged();
          }
        }, 800);

        // 添加选区变化事件（使用 FWorkbook）
        // 用于检测拖拽操作完成后的选区变化，并广播选中单元格是否含字段元数据
        let selectionDisposer: (() => void) | undefined;
        try {
          selectionDisposer = fWorkbook.onSelectionChange?.(
            (selection: any) => {
              if (!selection) return;
              // 提取当前激活单元格坐标（兼容数组 / 对象多种事件形态）
              const selArr = Array.isArray(selection) ? selection : (selection.selection || [selection]);
              const cur = selArr[0];
              const row = cur?.actualRow ?? cur?.row ?? cur?.startRow;
              const col = cur?.actualColumn ?? cur?.col ?? cur?.startColumn;
              if (row == null || col == null) return;
              lastSelectionCellRef.current = { row, col };

              // 仅「单个单元格」选区才允许打开明细画布：
              // 整行/整列选择（点行号/列号）是跨行列的范围选区，其首格会被解析为 (行,0)，
              // 若此前该行激活列恰为标记列（锚点保留），就会误命中标记 → 未点击标记格也弹出明细设置框。
              const startRow = cur?.startRow ?? cur?.actualRow ?? row;
              const endRow = cur?.endRow ?? cur?.actualRow ?? row;
              const startCol = cur?.startColumn ?? cur?.actualColumn ?? col;
              const endCol = cur?.endColumn ?? cur?.actualColumn ?? col;
              const isSingleCell = startRow === endRow && startCol === endCol;

              // 命中「明细表标记」格 → 打开对应的明细表独立画布（按双击标记开窗）。
              // 合并单元格被选中时，Univer 选区是整块矩形（startRow..endRow 跨多行/列），
              // isSingleCell 恒为 false，导致此前「合并后打不开明细表」。
              // 修复：当该范围恰为某个合并区域（与 getMergeData 吻合）时，同样视为可点击对象，
              // 遍历块内所有格查找标记；整行/整列等普通范围不匹配合并而不打开（保留原防误命中）。
              const isMergeBlock =
                !isSingleCell &&
                ((sheetRef.current as any)?.getMergeData?.() || []).some((m: any) => {
                  const rg = typeof m.getRange === 'function' ? m.getRange() : m;
                  const msr = rg?.startRow ?? rg?.startRowIndex;
                  const msc = rg?.startColumn ?? rg?.startColumnIndex;
                  const mer = rg?.endRow ?? rg?.endRowIndex;
                  const mec = rg?.endColumn ?? rg?.endColumnIndex;
                  return msr === startRow && msc === startCol && mer === endRow && mec === endCol;
                });
              if (!isLoadingRef.current && (isSingleCell || isMergeBlock)) {
                for (let r = startRow; r <= endRow; r++) {
                  for (let c = startCol; c <= endCol; c++) {
                    const markerMeta = cellFieldMetaMap.current[`${r}_${c}`];
                    if (markerMeta && markerMeta.cellType === 'detailTableMarker') {
                      const idx = Number(markerMeta.detailTable);
                      if (!Number.isNaN(idx) && onDetailMarkerOpenRef.current) {
                        onDetailMarkerOpenRef.current(idx);
                      }
                      return;
                    }
                  }
                }
              }
              // 按字段 ID 定位（标签格回退到相邻字段格，与右键菜单逻辑一致）
              const hasField = !!resolveCellFieldId(row, col);
              const meta = hasField ? resolveCellMeta(row, col) : null;
              // 广播选中状态：无字段元数据 → 父组件禁用属性按钮（参照 既有规范 controlOperLimits 的禁用行为，不弹提示）
              window.dispatchEvent(new CustomEvent('univer-cell-selected', {
                detail: { row, col, hasField, fieldAttr: meta?.fieldAttr ?? null, onlyShow: meta?.onlyShow ?? false },
              }));
            }
          );
        } catch (e) {
          console.warn('[Univer Init] 添加选区变化事件失败:', e);
        }

        // 监听 Univer 内部事件：选区拖拽移动结束（由 MoveRangeRenderController 触发）
        // 注意：此事件独立于 react-dnd，是 Univer 内置的单元格拖拽功能
        // 通过检测连续的值变化来判断拖拽移动是否完成
        console.log('[Drag] ✅ 单元格拖拽功能已启用（Univer 内置功能）');
        console.log('[Drag] 支持的操作: 选中单元格 → 拖拽边框移动到新位置');
        console.log('[Drag] 视觉反馈: 半透明蓝色填充 + 亮色边框预览');

        // 加载布局数据
        // ⚠️ 两处关键修正（修复「保存后刷新页面，同一字段仍可重复拖入」）：
        // 1) 在定时器「触发时」通过 layoutDataRef 读取最新数据：本 effect 依赖只有 [sheetName]，
        //    直接读 layoutData 会捕获到初始的空 {}（真实布局是异步从后端取回的）。
        // 2) 空布局绝不能调用 loadLayoutData：它会先清空 cellFieldMetaMap 再清空整表。
        //    本处延时 300ms，晚于主 effect（100ms）的真实数据加载，
        //    一旦用空数据执行，就会把刚恢复的字段元数据全部抹掉，
        //    表现为刷新后「同一字段可重复拖入」且「只读/可编辑/必填」失效。
        setTimeout(() => {
          const latest = layoutDataRef.current;
          if (!hasLayoutContent(latest)) {
            console.log('[Layout] 初始化时布局数据尚未加载，跳过（避免抹掉已恢复的字段元数据）');
            return;
          }
          const sheetData = resolveSheetData(latest);
          if (sheetData) {
            loadLayoutData(sheetData, layoutType);
          } else {
            console.log('[Layout] 未找到对应 Sheet 的数据:', {
              sheetName,
              availableSheets: latest?.sheets ? Object.keys(latest.sheets) : null,
            });
          }
        }, 300);

        // 调试：输出 canvas 尺寸（确认手动计算方案的基础数据）
        setTimeout(() => {
          const canvasEl = containerRef.current?.querySelector('canvas');
          const canvasRect = canvasEl?.getBoundingClientRect();
          console.log('[Univer Init] Canvas 尺寸:', canvasRect ? {
            width: canvasRect.width.toFixed(0), height: canvasRect.height.toFixed(0),
            left: canvasRect.left.toFixed(0), top: canvasRect.top.toFixed(0),
          } : '无 canvas');
        }, 500);

        // 保存清理函数引用，在 useEffect cleanup 时使用
        (attemptInit as any).cleanup = () => {
          // 从「激活实例栈」移除本实例，并把 window 桥接全局恢复为栈顶（即上一个存活实例）
          const instObj = activeInstRef.current;
          if (instObj) {
            const i = __univerActiveStack.indexOf(instObj);
            if (i >= 0) __univerActiveStack.splice(i, 1);
            activeInstRef.current = null;
            __applyTopToWindow();
          }
          if (valueChangeDisposer && typeof valueChangeDisposer === 'function') valueChangeDisposer();
          if (selectionDisposer && typeof selectionDisposer === 'function') selectionDisposer();
          if (changeTimer) clearTimeout(changeTimer);
          if (guardTimer) clearInterval(guardTimer);
          if (univerRef.current) {
            try { (univerRef.current as any).dispose(); } catch (e) { console.error('清理失败:', e); }
          }
        };
      } catch (error) {
        console.error('Univer初始化失败:', error);
        const errMsg = (error as Error).message;
        setInitError(errMsg || '未知错误');
        if (errMsg?.includes('Expect') && errMsg?.includes('dependency')) {
          const depMatch = errMsg.match(/for id "([^"]+)"/);
          console.error('DI依赖缺失:', depMatch?.[1] || '未知');
          message.error(`Univer依赖缺失: "${depMatch?.[1] || '未知'}"`);
        } else {
          message.error('Univer表格初始化失败：' + errMsg);
        }
      }
    };

    // 启动递归 RAF 等待 containerRef.current
    rafId = requestAnimationFrame(attemptInit);

    // useEffect cleanup：取消待执行的 RAF 并执行资源清理
    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      initRef.current = false;
      if ((attemptInit as any).cleanup) {
        (attemptInit as any).cleanup();
      }
    };
  }, [sheetName]);

  // ──────────────────────────────────────────────
  // 复制 / 剪切 / 粘贴：字段元数据跟随与防重复
  // - 复制字段 → 粘贴会产生重复绑定 → 清除目标值并提示「字段不能复制」
  // - 剪切字段 → 粘贴后字段元数据跟随到新位置（避免绑定丢失）
  // 说明：Univer 的 beforeCommandExecuted 仅通知、无法取消，故在粘贴侧拦截处理；
  //       复制/剪切前用 onBeforePaste 暂存源字段元数据，粘贴后用 onPaste 处理目标。
  // ──────────────────────────────────────────────
  useEffect(() => {
    if (!initialized || !fUniverRef.current) return;
    const fUniver = fUniverRef.current;

    /**
     * 收集指定范围内所有「结构化单元格」（字段格 + 明细表标记格）。
     *
     * 【为什么要优先遍历元数据 Map，而不是逐格扫描选区】
     * 逐格扫描的复杂度是 O(选区面积)，划整列/整表时会扫到几万格，既卡顿又容易
     * 在扫描上限处**漏判**（旧实现有 400 格上限，字段落在其后就会被漏过）。
     * 而结构化格子在内存 Map 里就那么几百个，遍历 Map 是 O(元数据量)，
     * 与选区大小无关 —— 既不漏判也不卡顿。
     * 仅当 Map 尚未回填（刷新后）才回退到逐格扫描。
     */
    const collectStructuredHits = (
      range: { startRow: number; endRow: number; startColumn: number; endColumn: number } | null,
    ): Array<{ kind: 'field' | 'detail'; name: string }> => {
      const sheet: any = sheetRef.current;
      if (!range || !sheet) return [];
      const inRange = (r: number, c: number) =>
        r >= range.startRow && r <= range.endRow &&
        c >= range.startColumn && c <= range.endColumn;
      const hits: Array<{ kind: 'field' | 'detail'; name: string }> = [];
      // 命中一个即可阻断；多收集几个仅用于提示文案，设上限避免超大选区时空转
      const MAX_COLLECT = 50;

      // ① 遍历元数据 Map（与选区大小无关）
      const map: any = cellFieldMetaMap.current;
      if (map && typeof map === 'object') {
        for (const key of Object.keys(map)) {
          if (hits.length >= MAX_COLLECT) break;
          const m = map[key];
          if (!isStructuredCellMeta(m)) continue;
          const sep = String(key).indexOf('_');
          const r = Number(String(key).slice(0, sep));
          const c = Number(String(key).slice(sep + 1));
          if (!Number.isFinite(r) || !Number.isFinite(c) || !inRange(r, c)) continue;
          hits.push({
            kind: m.cellType === 'detailTableMarker' ? 'detail' : 'field',
            name: structuredCellName(m),
          });
        }
      }

      // ② Map 未覆盖（刷新后元数据尚未回填）→ 逐格回退扫描
      if (hits.length === 0) {
        const isFieldCell = (window as any).__excelDesignIsFieldCell;
        if (typeof isFieldCell === 'function') {
          const area = (range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1);
          const scanned = Math.min(area, 2000);
          let n = 0;
          for (let r = range.startRow; r <= range.endRow && n < scanned; r++) {
            for (let c = range.startColumn; c <= range.endColumn && n < scanned; c++) {
              n++;
              let hit = false;
              try { hit = !!isFieldCell(r, c); } catch { hit = false; }
              if (!hit) continue;
              let name = '';
              try {
                const v = sheet.getRange(r, c)?.getValue?.();
                name = (typeof v === 'string' && extractFieldNameFromDisplay(v)) || '';
              } catch { /* ignore */ }
              hits.push({ kind: 'field', name });
              if (hits.length >= MAX_COLLECT) break;
            }
          }
        }
      }
      return hits;
    };

    // 当前选区内的结构化单元格（快捷键拦截用；右键菜单走 __excelDesignIsStructuredRange）
    const isStructuredSelection = (): Array<{ kind: 'field' | 'detail'; name: string }> =>
      collectStructuredHits(getSelectionRange());

    const buildCopyBlockTip = (hits: Array<{ kind: 'field' | 'detail'; name: string }>): string => {
      const TAIL = '不能复制。如需调整位置请使用「剪切」。';
      const named = hits.filter((h) => h.name);
      // 单个：直接点名，提示更明确（与字段/明细表单格复制时的文案一致）
      if (hits.length === 1) {
        const only = named[0];
        return only
          ? `${only.kind === 'detail' ? '明细表' : '字段'}「${only.name}」已存在于表格中，${TAIL}`
          : `该单元格已绑定表单结构，${TAIL}`;
      }
      // 范围选中：汇总数量 + 举例，避免长列表刷屏
      const detailCount = hits.filter((h) => h.kind === 'detail').length;
      const fieldCount = hits.length - detailCount;
      const parts: string[] = [];
      if (fieldCount) parts.push(`${fieldCount} 个字段`);
      if (detailCount) parts.push(`${detailCount} 个明细表`);
      const sample = named.slice(0, 3).map((h) => h.name).join('、');
      const tail = sample ? `（${sample}${hits.length > 3 ? ' 等' : ''}）` : '';
      return `所选区域包含 ${parts.join(' 和 ')}${tail}，${TAIL}`;
    };

    /**
     * 读取当前选区的首个选区，返回 ISelectionCell 形状
     * （含 startRow/endRow/startColumn/endColumn/actualRow/actualColumn）。
     *
     * ⚠️ 关键修正：sheetRef.current 是 **FWorksheet facade**，其 getSelection() 返回
     * **FSelection 实例**，而 FSelection 自身**没有** startRow / actualRow / row 等属性
     * （它只暴露 getCurrentCell() / getActiveRange() / getActiveRangeList() 方法）。
     * 早期代码直接读 `sel.startRow ?? sel.actualRow ?? sel.row`，全部为 undefined →
     * 取值判空后 getPrimaryCell / getSelectionRange **一直返回 null**，
     * 连带使粘贴侧的「字段元数据跟随 / 字段不能复制兜底清理」静默失效。
     * 此处统一兼容 Facade 与原始选区数组两种形状。
     */
    const readSelectionCell = (): any | null => {
      try {
        const sheet: any = sheetRef.current;
        const sel: any = sheet?.getSelection?.();
        if (!sel) return null;
        // Facade FSelection：坐标必须经 getCurrentCell() 取
        if (typeof sel.getCurrentCell === 'function') {
          const cell = sel.getCurrentCell?.();
          return cell && typeof cell === 'object' ? cell : null;
        }
        // 兼容原始选区数组结构
        const arr = Array.isArray(sel) ? sel : (sel?.selection || [sel]);
        const cur = arr?.[0];
        return cur && typeof cur === 'object' ? cur : null;
      } catch { /* ignore */ }
      return null;
    };

    // 取当前激活单元格坐标（优先实时选区，回退到最近缓存）
    const getPrimaryCell = (): { row: number; col: number } | null => {
      const cur = readSelectionCell();
      const row = cur?.actualRow ?? cur?.row ?? cur?.startRow;
      const col = cur?.actualColumn ?? cur?.col ?? cur?.startColumn;
      if (row != null && col != null) return { row, col };
      return lastSelectionCellRef.current;
    };

    // 取当前选区的完整范围（含起止行列）
    //
    // ⚠️ Univer Facade 的两个取值来源各错一半，必须合并使用：
    //  ① FSelection.getCurrentCell() —— 单格选区准确；多格划选时会**退化成主单元格**，
    //     导致区内其它字段被漏判（表现为「划范围复制拦不住」）。
    //  ② FSelection.getActiveRange() —— 多格划选准确；单格选区会返回**非法尺寸**
    //     （实测 A8 单格 → getRow()=7, getHeight()=7, getWidth()=0），
    //     直接换算会算出 endColumn = -1 的倒挂范围，同样漏判。
    // 因此取两者的**并集**，并丢弃高/宽 < 1 的非法候选。
    const getSelectionRange = (): {
      startRow: number; endRow: number; startColumn: number; endColumn: number;
    } | null => {
      let sR = Infinity, sC = Infinity, eR = -Infinity, eC = -Infinity;
      const accept = (r0: any, c0: any, r1: any, c1: any) => {
        const v = [r0, c0, r1, c1].map((x) => Number(x));
        if (!v.every((x) => Number.isFinite(x))) return;
        const [a, b, c, d] = v;
        if (c - a + 1 < 1 || d - b + 1 < 1) return; // 非法尺寸（如 w=0）直接丢弃
        if (a < sR) sR = a;
        if (b < sC) sC = b;
        if (c > eR) eR = c;
        if (d > eC) eC = d;
      };

      // 来源 ①：ISelectionCell
      const cur = readSelectionCell();
      if (cur) {
        accept(
          cur.startRow ?? cur.actualRow ?? cur.row,
          cur.startColumn ?? cur.actualColumn ?? cur.col,
          cur.endRow ?? cur.actualRow ?? cur.row,
          cur.endColumn ?? cur.actualColumn ?? cur.col,
        );
      }

      // 来源 ②：FRange（getRow/getColumn + getHeight/getWidth）
      try {
        const sheet: any = sheetRef.current;
        const ar: any = sheet?.getSelection?.()?.getActiveRange?.();
        if (ar) {
          const r0 = typeof ar.getRow === 'function' ? ar.getRow() : ar.row;
          const c0 = typeof ar.getColumn === 'function' ? ar.getColumn() : ar.column;
          const h = typeof ar.getHeight === 'function' ? ar.getHeight() : 1;
          const w = typeof ar.getWidth === 'function' ? ar.getWidth() : 1;
          accept(r0, c0, Number(r0) + Number(h) - 1, Number(c0) + Number(w) - 1);
        }
      } catch { /* ignore */ }

      if (eR < 0) return null;
      return { startRow: sR, endRow: eR, startColumn: sC, endColumn: eC };
    };

    // 供 Univer 原生菜单判定「当前格是否为结构化格（字段格 / 明细表标记格）」
    // → 用于把「复制」菜单项置灰。
    // Univer 侧实现：univer/packages/sheets-ui/src/menu/menu.ts 的 getExcelDesignFieldCellDisable$
    (window as any).__excelDesignIsFieldCell = (row: number, col: number) => {
      try {
        const meta = getCellFieldMeta(row, col);
        if (meta) return isStructuredCellMeta(meta);
        // 兜底：刷新后 Map 可能为空，改按值判断（字段占位符形如 "📝 ${field_1}"）
        const sheet: any = sheetRef.current;
        const v = sheet?.getRange?.(row, col)?.getValue?.();
        return typeof v === 'string' && v.includes('${');
      } catch {
        return false;
      }
    };

    // univer-lib 补丁回调：结构化格操作被拦截时（编辑入口 / 清空内容 / 清除全部），
    // 统一经此用 antd message 提示（sheets 包无 IMessageService，只能回调 React 侧）。
    // 注：字段格/标签格/元素格已允许被 Delete 清除，这里只剩「明细表标记格」会被拦。
    (window as any).__excelDesignNotifyBlocked = () => {
      message.warning('明细表标记不可直接编辑或清除，如需删除请在「表单结构」中操作。');
    };

    /**
     * 范围感知版判定：给定范围，命中任一结构化格即返回 true。
     * 供 Univer 的右键菜单禁用态使用（见 univer-lib getExcelDesignFieldCellDisable$）——
     * 菜单拿到的是整个选区，必须按**整块范围**判定；只看 primary 单格会漏判划选的情况。
     */
    (window as any).__excelDesignIsStructuredRange = (
      startRow: number, endRow: number, startColumn: number, endColumn: number,
    ): boolean => {
      try {
        const hits = collectStructuredHits({
          startRow: Number(startRow), endRow: Number(endRow),
          startColumn: Number(startColumn), endColumn: Number(endColumn),
        });
        return hits.length > 0;
      } catch {
        return false;
      }
    };

    /**
     * 「不可被 Delete/Backspace/清除内容 直接清掉」的判定（供 univer-lib 的
     * ClearSelectionContentCommand / ClearSelectionAllCommand 补丁使用）。
     *
     * 与 __excelDesignIsStructuredRange 的分工：
     *  - StructuredRange：命中**任何**结构化格（字段格 / 明细表标记格 / 配置型元素）
     *    → 用于把「复制」菜单置灰（复制字段会产生重复绑定）。
     *  - ProtectedRange：只命中【明细表标记格 / 配置型元素格】
     *    → 用于「清除内容」是否整体取消。
     *
     * ★ 字段格与标签格**不再**被拦截：Delete/Backspace 现在可以直接删除单元格中的字段，
     *   删除后的元数据由应用层按「只清被操作的那一格」的语义收尾（同字段的标签保留）。
     */
    (window as any).__excelDesignIsProtectedRange = (
      startRow: number, endRow: number, startColumn: number, endColumn: number,
    ): boolean => {
      try {
        const r0 = Number(startRow), r1 = Number(endRow);
        const c0 = Number(startColumn), c1 = Number(endColumn);
        if (![r0, r1, c0, c1].every((x) => Number.isFinite(x))) return false;
        // 遍历元数据 Map（O(元数据量)），与选区大小无关
        const map: any = cellFieldMetaMap.current;
        for (const key of Object.keys(map || {})) {
          const m = map[key];
          if (!m) continue;
          const t = (m as any).cellType;
          // ★ 现在只有「明细表标记格」受保护：删除它会级联删除整张明细表（数据关联失效），
          //   属于不可逆操作，必须走「表单结构」面板显式删除。
          //   字段格 / 标签格 / 元素格（含配置型元素）均已放开：Delete/Backspace 可直接删除。
          if (t !== 'detailTableMarker') continue;
          const sep = String(key).indexOf('_');
          const r = Number(String(key).slice(0, sep));
          const c = Number(String(key).slice(sep + 1));
          if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
          if (r >= r0 && r <= r1 && c >= c0 && c <= c1) return true;
        }
        return false;
      } catch {
        return false;
      }
    };

    /** 单格保护判定：供 Univer 清除命令从 cellValue 中精确剔除明细表标记格 */
    (window as any).__excelDesignIsProtectedCell = (row: number, col: number): boolean => {
      const meta: any = cellFieldMetaMap.current[`${Number(row)}_${Number(col)}`];
      return meta?.cellType === 'detailTableMarker';
    };

    /**
     * 原生「清除内容 / 清除全部」只清 Univer 的 cellValue，可能连 cell.f 都不枚举；
     * 这里按清除范围直接清我们自己的公式配置/样式标记，避免双击仍弹插入公式框。
     */
    (window as any).__excelDesignClearCustomStateRange = (
      startRow: number, endRow: number, startColumn: number, endColumn: number,
    ): void => {
      const r0 = Number(startRow), r1 = Number(endRow);
      const c0 = Number(startColumn), c1 = Number(endColumn);
      if (![r0, r1, c0, c1].every((x) => Number.isFinite(x))) return;
      const inRange = (r: number, c: number) => r >= r0 && r <= r1 && c >= c0 && c <= c1;
      [...Object.keys(formulaCfgMapRef.current), ...Object.keys(styleSourceRef.current)]
        .forEach((key) => {
          const [r, c] = key.split('_').map(Number);
          if (!Number.isNaN(r) && !Number.isNaN(c) && inRange(r, c)) clearCustomCellState(r, c);
        });
      Array.from(userStyledCellsRef.current).forEach((key) => {
        const [r, c] = String(key).split('_').map(Number);
        if (!Number.isNaN(r) && !Number.isNaN(c) && inRange(r, c)) clearCustomCellState(r, c);
      });
    };

    // 复制/剪切时（onBeforeCopy）暂存**源选区**内的字段元数据
    //
    // ⚠️ 必须挂在 onBeforeCopy（复制/剪切发生的那一刻），不能挂 onBeforePaste：
    //    onBeforePaste 触发时当前选区已经切换到**目标**区域，读到的是目标而非源，
    //    于是剪切的元数据永远搬不过去 —— 表现为「剪切后粘贴，只读/可编辑/必填全丢」。
    const captureSourceFieldMeta = (
      srcRange: { startRow: number; endRow: number; startColumn: number; endColumn: number } | null,
      copyType: string,
    ) => {
      // 每次复制/剪切都重置，避免沿用上一次的过期元数据
      clipboardFieldMetaRef.current = null;
      if (!srcRange) return;
      const cells: { row: number; col: number; meta: any }[] = [];
      for (let r = srcRange.startRow; r <= srcRange.endRow; r++) {
        for (let c = srcRange.startColumn; c <= srcRange.endColumn; c++) {
          const meta = getCellFieldMeta(r, c);
          if (meta) { cells.push({ row: r, col: c, meta }); continue; }
          // 兜底：刷新后 Map 可能为空，但值残留 → 从 ${fieldName} 还原最小元数据
          try {
            const sheet: any = sheetRef.current;
            const v = sheet?.getRange?.(r, c)?.getValue?.();
            if (v && String(v).includes('${')) {
              const name = (String(v).match(/\$\{([^}]+)\}/) || [])[1];
              if (name) {
                cells.push({
                  row: r, col: c,
                  meta: { fieldName: name, cellType: 'field', fieldAttr: 0 },
                });
              }
            }
          } catch { /* ignore */ }
        }
      }
      const customCells: { row: number; col: number; list?: FormulaConfig[]; style?: any; styled?: boolean }[] = [];
      for (let r = srcRange.startRow; r <= srcRange.endRow; r++) {
        for (let c = srcRange.startColumn; c <= srcRange.endColumn; c++) {
          const key = `${r}_${c}`;
          const list = formulaCfgMapRef.current[key];
          const style = styleSourceRef.current[key];
          const styled = userStyledCellsRef.current.has(key);
          if (list || style || styled) {
            customCells.push({ row: r, col: c, list: list ? list.map((x) => ({ ...x })) : undefined, style, styled });
          }
        }
      }
      clipboardFieldMetaRef.current = { range: srcRange, cells, customCells, copyType };
    };

    /**
     * 粘贴前（onBeforePaste）决策 —— **返回 false 可彻底取消本次粘贴**。
     *
     * 这是「字段不可复制」真正生效的执行点：Univer 的 onBeforeCopy 是通知型钩子
     * （返回值被忽略），无法取消复制本身；所以复制拦不住时，至少保证**粘贴不发生**，
     * 从根上杜绝重复字段绑定。
     *
     * 剪切（CUT）则放行，并把元数据（含 fieldAttr 只读/可编辑/必填）整体搬到目标位置。
     */
    const handleBeforePaste = (): boolean => {
      const clip = clipboardFieldMetaRef.current;
      // ⚠️ 不在入口清空 ref：
      //   COPY 被拦截（return false）后系统剪贴板里仍装着被复制的字段内容，
      //   用户再次粘贴会再次触发 onBeforePaste —— 此时必须仍读到这份源元数据才能继续拦截。
      //   若在这里清空，第二次粘贴 clip 为 null 直接 return true（放行），
      //   表现为「第一次粘贴被提示、第二次粘贴又把字段粘进来了」。
      //   只有两种情形需要清空：① 剪切粘贴成功（内容已消费）；② 用户发起新的复制/剪切
      //   （onBeforeCopy 会重置 ref）。普通粘贴（非结构化内容）也无需清空，ref 会被下次 copy 覆盖。
      const dest = getPrimaryCell();
      const sheet: any = sheetRef.current;
      if (!dest || !sheet) return true;

      // ★ 目标格是设计器管理的标记格（字段 / 明细表标记 / 配置型元素）时，
      //   普通内容粘贴一律拒绝覆盖：这些格子的显示值由 fieldMeta 决定，
      //   粘贴后会先闪一下再被防篡改还原，且若粘的是另一个 ${字段名} 还会被
      //   「坐标错位自愈」当成合法平移而保留入库、丢失原字段绑定。
      //   剪切(CUT)是设计器支持的移动字段操作，交由下方专用分支搬移元数据，此处不拦。
      if (clip?.copyType !== 'CUT' && isStructuredCellMeta(getCellFieldMeta(dest.row, dest.col))) {
        message.warning('该单元格是字段或元素标记，不允许粘贴覆盖；如需移动请使用「剪切」。');
        return false;
      }

      const customCells = clip?.customCells || [];
      if (!clip || (clip.cells.length === 0 && customCells.length === 0)) return true; // 普通粘贴，放行

      const structCells = clip.cells.filter((c) => isStructuredCellMeta(c.meta));
      const hasFormulaCfg = customCells.some((c) => c.list?.length);
      if (structCells.length === 0 && !hasFormulaCfg) return true; // 只剪切了纯展示内容 → 放行

      // 目标 = 源选区形状 + 偏移（onBeforePaste 触发时选区已在目标位置）
      const dRow = dest.row - clip.range.startRow;
      const dCol = dest.col - clip.range.startColumn;
      if (dRow === 0 && dCol === 0) return true; // 原地粘贴，无需搬移

      if (clip.copyType !== 'CUT') {
        // 复制结构化格 → 取消粘贴（比「粘贴后再清理」更彻底，不会残留脏值/脏样式）
        // 注意：此处**保留** clipboardFieldMetaRef，不清空 —— 系统剪贴板里仍装着被复制的
        // 字段内容，用户再次粘贴（第二次、第三次……）时 onBeforePaste 仍会读到本 ref 并继续拦截。
        message.warning('字段与明细表不能复制，本次粘贴已取消。如需调整位置请使用「剪切」。');
        return false;
      }

      // 剪切：元数据整体跟随到新位置（标签格 / 字段占位符格 / 明细表标记都跟随）
      let moved = 0;
      clip.cells.forEach(({ row, col, meta }) => {
        const tr = row + dRow;
        const tc = col + dCol;
        if (tr < 0 || tc < 0) return;
        delete cellFieldMetaMap.current[`${row}_${col}`];
        cellFieldMetaMap.current[`${tr}_${tc}`] = meta;
        try {
          setCellField(workbookRef.current, sheet, tr, tc, meta);
          moved += 1;
        } catch (e) {
          console.warn('[Clipboard] 重新绑定字段元数据失败:', `${tr}_${tc}`, e);
        }
      });
      // 公式配置 / 样式标记随剪切一起搬；表达式里的 A1 引用按位移修正
      const cutShift = { rowDelta: dRow, colDelta: dCol };
      customCells.forEach(({ row, col, list, style, styled }) => {
        const tr = row + dRow;
        const tc = col + dCol;
        if (tr < 0 || tc < 0) return;
        const oldKey = `${row}_${col}`;
        const newKey = `${tr}_${tc}`;
        delete formulaCfgMapRef.current[oldKey];
        delete styleSourceRef.current[oldKey];
        userStyledCellsRef.current.delete(oldKey);
        if (list?.length) {
          formulaCfgMapRef.current[newKey] = list.map((c) => ({ ...c, expr: shiftFormulaRefs(c.expr, cutShift) }));
        }
        if (style) styleSourceRef.current[newKey] = style;
        if (styled) userStyledCellsRef.current.add(newKey);
      });
      if (moved > 0 || hasFormulaCfg) {
        if (moved > 0) message.success(`已移动 ${moved} 个字段到新位置（属性已保留）`);
        // 粘贴动作发生在本钩子返回之后，稍作延迟再落一次样式，
        // 避免粘贴写入的单元格样式覆盖掉 applyFieldAttrStyle 的属性配色
        setTimeout(() => {
          clip.cells.forEach(({ row, col, meta }) => {
            const tr = row + dRow;
            const tc = col + dCol;
            if (tr < 0 || tc < 0) return;
            try {
              setCellField(workbookRef.current, sheetRef.current, tr, tc, meta);
            } catch (e) { /* ignore */ }
          });
          customCells.forEach((c) => c.list?.forEach((item) => {
            formulaFieldNames(item).forEach((name) => refreshFormulaTargetDisplay(name));
          }));
          try {
            const data = saveLayoutData();
            if (data) onLayoutChangeRef.current?.(data);
          } catch (e) { console.warn('[Clipboard] 同步布局失败:', e); }
        }, 0);
      }
      // 剪切粘贴成功：源内容已消费，清空 ref（避免后续无关粘贴误判）
      clipboardFieldMetaRef.current = null;
      return true;
    };

    // ──────────────────────────────────────────────
    // 拦截「复制」：选区（含划范围）内命中结构化单元格时禁止复制
    //   结构化单元格 = 字段格（主表字段 / 各明细子画布内的明细字段）
    //                + 明细表标记格（主画布上的明细表入口）
    //
    // 【为什么必须在这里拦 keydown】
    // Univer 的 onBeforeCopy 是**通知型**钩子 —— 其返回值在
    // univer-lib/sheets-ui generateCopyContent() 中被直接忽略：
    //     hooks.forEach(h => h.onBeforeCopy?.(workbookId, worksheetId, range, copyType));
    //     const copyContent = this._generateCopyContent(...);   // 无条件继续
    // 因此无法用它取消复制。现有防线只覆盖了右键菜单（__excelDesignIsFieldCell
    // → getExcelDesignFieldCellDisable$ 把「复制」置灰），而 Ctrl+C 快捷键与工具栏
    // 按钮走独立路径，不受菜单禁用态影响 → 字段/明细表仍可被复制并粘出重复绑定。
    // 故在**捕获阶段**拦截 keydown，从源头 preventDefault，保证行为与菜单置灰一致。
    // （粘贴侧 handlePasteFieldMeta 仍有兜底清理，双保险。）
    // ──────────────────────────────────────────────
    /**
     * 判断焦点是否真的落在「文本输入态」。
     *
     * ⚠️ 不能只看 `isContentEditable`：Univer 在**选中单元格**时就会把焦点挂到它那个
     * 隐藏的 contenteditable 单元格编辑器上（这是常态交互，用来接收键盘/IME 输入）。
     * 若据此判定「正在输入」并放行，复制拦截会被整体绕过 —— 实测 trace 为
     *   activeElement=DIV editable=true → bail:input
     * 因此 contenteditable 还必须**可见且有内容**（真正在编辑某个格子）才算输入态。
     */
    const isRealTextEntry = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      // 工具栏搜索框等真实表单控件
      if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
      if (!el.isContentEditable) return false;
      const rect = el.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0;
      return visible && !!el.textContent;
    };

    const blockCopyOnFieldCell = (e: KeyboardEvent) => {
      // 仅拦复制：Ctrl/Cmd + C（兼容大小写与输入法 Ctrl+C 直送场景）
      if (!(e.ctrlKey || e.metaKey) || (e.key !== 'c' && e.key !== 'C')) return;
      // 用户正在输入框里打字时放行（复制的是自己刚输入的文本，不是表格内容）
      if (isRealTextEntry(document.activeElement as HTMLElement | null)) return;

      // 整个选区逐格判定：只要命中任一结构化格（字段 / 明细表标记）就整体禁止复制
      const hits = isStructuredSelection();
      if (hits.length === 0) return; // 未命中 → 正常复制（标签、文本、空白、元素格均可复制）

      // ⚠️ 这里**只提示、不 preventDefault**。
      // 若在此中断快捷键链，Univer 的 copy 不会执行 → onBeforeCopy 不触发 →
      // 粘贴时无从判断剪贴板里装的是什么，于是把**上一次遗留的旧内容**粘了出去
      // （实测会在空白区粘出 ${field} 占位符，进而让「哪些格是字段」的判定越来越乱，
      //   表现为「粘贴几次后范围又可以复制了」）。
      // 放行复制让来源可被 onBeforeCopy 记录，再由 onBeforePaste 确定性取消粘贴，
      // 右键菜单另有 disabled$ 兜底。净效果仍是「复制出来的字段粘不进去」。
      message.warning(buildCopyBlockTip(hits));
    };

    window.addEventListener('keydown', blockCopyOnFieldCell, true);

    // 诊断：粘贴菜单项受 Univer 的 disabled$ 控制（剪贴板不支持且无内部缓存 → 灰；或缺编辑权限 → 灰）
    const supportClipboard =
      typeof navigator.clipboard !== 'undefined' &&
      typeof navigator.clipboard.readText !== 'undefined';
    console.log('[Clipboard] supportClipboard =', supportClipboard,
      '(false 说明非 localhost/https，navigator.clipboard 不可用，粘贴依赖 Univer 内部 copyId)');

    /**
     * 注册剪贴板钩子。
     *
     * ⚠️ 关键修正：FUniver facade **并没有** onBeforePaste / onCopy / onPaste 这些方法
     *    （它们只是 ISheetClipboardService 内部 hook 的回调名）。早期写成
     *    `fUniver.onBeforePaste?.(fn)` 实际是 `undefined?.()` —— 钩子从未注册，
     *    导致「剪切后元数据不跟随、只读/可编辑/必填全丢」这一整段逻辑是死代码。
     *    正确做法是经 injector 取 ISheetClipboardService 后 addClipboardHook。
     */
    let hookDisposable: any = null;
    try {
      const clipboardService = clipboardServiceRef.current || (window as any).__univerClipboardService;
      if (clipboardService?.addClipboardHook) {
        hookDisposable = clipboardService.addClipboardHook({
          id: 'excel-design-field-clipboard',
          // 复制/剪切发生时触发：此刻选区还是**源**，可正确暂存元数据与操作类型
          onBeforeCopy: (_unitId: string, _subUnitId: string, srcRange: any, copyType: any) => {
            captureSourceFieldMeta(
              srcRange
                ? {
                    startRow: Number(srcRange.startRow),
                    endRow: Number(srcRange.endRow),
                    startColumn: Number(srcRange.startColumn),
                    endColumn: Number(srcRange.endColumn),
                  }
                : null,
              String(copyType ?? 'COPY'),
            );
          },
          // 粘贴前：返回 false 取消粘贴；剪切则放行并搬移元数据
          onBeforePaste: () => handleBeforePaste(),
        });
        console.log('[Clipboard] 已注册字段剪贴板钩子（复制拦截 / 剪切元数据跟随）');
      } else {
        console.warn('[Clipboard] 未取到 ISheetClipboardService，字段剪贴板保护未生效');
      }
    } catch (e) {
      console.warn('[Clipboard] 注册剪贴板钩子失败:', e);
    }

    return () => {
      hookDisposable?.dispose?.();
      window.removeEventListener('keydown', blockCopyOnFieldCell, true);
      delete (window as any).__excelDesignIsFieldCell;
      delete (window as any).__excelDesignIsStructuredRange;
      delete (window as any).__excelDesignIsProtectedRange;
      delete (window as any).__excelDesignIsProtectedCell;
      delete (window as any).__excelDesignClearCustomStateRange;
      delete (window as any).__excelDesignNotifyBlocked;
    };
  }, [initialized, getCellFieldMeta, setCellField, saveLayoutData, refreshFormulaTargetDisplay]);

  // 暴露接口给父组件（通过 window 桥接）
  // 使用 Facade API (FWorkbook/FWorksheet)
  // ──────────────────────────────────────
  useEffect(() => {
    if (workbook) {
      // ── 字段属性（参照 既有规范 excel 设计器）：0不显示/1只读/2可编辑/3必填 + 禁止手工编辑(onlyShow) ──

      // 解析某坐标（含左右邻格）对应的字段名：标签格右侧即为字段占位符 ${name}
      const resolveFieldNameAt = (row: number, col: number): string | null => {
        const sheet0 = sheetRef.current;
        if (!sheet0) return null;
        const nameAt = (r: number, c: number): string | null => {
          let v: any;
          try { v = sheet0.getRange(r, c).getValue(); } catch { return null; }
          if (v == null || v === '') return null;
          return extractFieldNameFromDisplay(v);
        };
        const n = nameAt(row, col);
        if (n) return n;
        const maxC = sheet0.getMaxColumns?.() ?? 26;
        if (col + 1 < maxC) { const n2 = nameAt(row, col + 1); if (n2) return n2; }
        if (col - 1 >= 0) { const n3 = nameAt(row, col - 1); if (n3) return n3; }
        return null;
      };

      // 按字段名取权威元数据（内存 Map 优先，持久化布局兜底，坐标不重要）
      const findBaseMetaByName = (name: string): any => {
        let baseMeta: any = null;
        Object.values(cellFieldMetaMap.current).forEach((m) => {
          if (m && String((m as any).fieldName) === name) baseMeta = m;
        });
        if (!baseMeta) {
          const lCellData = resolveSheetData(layoutDataRef.current)?.cellData;
          if (lCellData) {
            Object.values(lCellData).forEach((rd: any) => {
              Object.values(rd || {}).forEach((cell: any) => {
                const fm = cell?.fieldMeta;
                if (fm && String(fm.fieldName) === name) baseMeta = fm;
              });
            });
          }
        }
        return baseMeta;
      };

      // 按字段名写入属性：更新该 fieldId 的全部条目（标签格+字段格），重写显示/样式并立即持久化。
      // onlyShow 仅在 可编辑(2)/必填(3) 下有意义；传入 undefined 时保留原值。
      const writeFieldAttrByName = (name: string, attrValue: number, onlyShow?: boolean) => {
        const sheet = sheetRef.current;
        if (!sheet) return;
        const baseMeta = findBaseMetaByName(name);
        if (!baseMeta) {
          console.warn('[setFieldAttr] 未找到字段元数据，name=' + name);
          return;
        }
        const fieldId = String(baseMeta.fieldId);
        const keepOnlyShow = onlyShow === undefined ? (baseMeta.onlyShow ?? false) : !!onlyShow;
        const finalOnlyShow = (attrValue === 2 || attrValue === 3) ? keepOnlyShow : false;

        // 必须更新「该 fieldId 的全部条目」：标签格与字段格在 Map 里是两个独立对象，
        // 决定图标/底色的正是「字段格」那一份，只改一个对象会出现「切了属性却没效果」。
        Object.values(cellFieldMetaMap.current).forEach((m: any) => {
          if (m && String(m.fieldId) === fieldId) {
            m.fieldAttr = attrValue;
            m.required = attrValue === 3;
            m.readonly = attrValue === 1;
            m.onlyShow = finalOnlyShow;
          }
        });
        // 仍同步 baseMeta 自身：它可能来自持久化布局兜底（不在 Map 中）
        baseMeta.fieldAttr = attrValue;
        baseMeta.required = attrValue === 3;
        baseMeta.readonly = attrValue === 1;
        baseMeta.onlyShow = finalOnlyShow;

        isRestoringRef.current = true; // 包裹写入，避免触发防篡改/变更处理器递归
        let updated = false;
        try {
          Object.entries(cellFieldMetaMap.current).forEach(([key, meta]) => {
            if (!meta || String((meta as any).fieldId) !== fieldId) return;
            const [r, c] = key.split('_').map(Number);
            try {
              const range = sheet.getRange(r, c);
              // 字段前面的图标随 fieldAttr 切换（不显示🚫 / 只读🔒 / 必填⚠️，可编辑沿用类型图标）
              range.setValue(getCellDisplayValue(meta as any));
              applyFieldAttrStyle(range, meta as any);
              updated = true;
            } catch (e) {
              console.warn('[setFieldAttr] 更新单元格失败:', e);
            }
          });
          // 兜底：Map 为空时按持久化布局坐标写回（载入即刻，坐标即权威）
          if (!updated) {
            const lCellData = resolveSheetData(layoutDataRef.current)?.cellData;
            if (lCellData) {
              Object.entries(lCellData).forEach(([rk, rd]: any) => {
                const r = Number(rk);
                Object.entries(rd || {}).forEach(([ck, cell]: any) => {
                  const fm = cell?.fieldMeta;
                  if (fm && String(fm.fieldId) === fieldId) {
                    const c = Number(ck);
                    cellFieldMetaMap.current[`${r}_${c}`] = fm;
                    try {
                      const range = sheet.getRange(r, c);
                      range.setValue(getCellDisplayValue(fm));
                      applyFieldAttrStyle(range, fm);
                    } catch (e) {
                      console.warn('[setFieldAttr] 兜底更新单元格失败:', e);
                    }
                  }
                });
              });
            }
          }
        } finally {
          setTimeout(() => { isRestoringRef.current = false; }, 0);
        }

        // 立即持久化布局，确保字段属性被保存
        notifyFieldsChanged();
        try {
          const data = saveLayoutData();
          if (data) onLayoutChangeRef.current?.(data);
        } catch (e) {
          console.warn('[setFieldAttr] 自动保存失败:', e);
        }
        console.log(`[setFieldAttr] 字段属性: fieldId=${fieldId}, attr=${attrValue}, onlyShow=${finalOnlyShow}, name=${name}`);
        // 通知设计器同步工具栏高亮状态（含 onlyShow）
        window.dispatchEvent(new CustomEvent('univer-field-attr-applied', { detail: { attr: attrValue, onlyShow: finalOnlyShow } }));
      };

      // 对外：按坐标设置字段属性（含特殊字段归一化）
      const setFieldAttr = (row: number, col: number, attrValue: number) => {
        const sheet = sheetRef.current;
        if (!sheet) return;
        try { reconcileMetaWithContent(sheet); } catch (e) { /* 按失败不阻断属性写入 */ }
        const name = resolveFieldNameAt(row, col);
        if (!name) {
          console.warn('[setFieldAttr] 未找到字段（单元格无占位符），row=' + row + ', col=' + col);
          return;
        }
        const finalAttr = normalizeFieldAttr(findBaseMetaByName(name), attrValue);
        writeFieldAttrByName(name, finalAttr);
      };

      // 对外：切换「禁止手工编辑」（仅 可编辑/必填 字段可设）
      const setFieldOnlyShow = (row: number, col: number, on: boolean) => {
        const sheet = sheetRef.current;
        if (!sheet) return;
        try { reconcileMetaWithContent(sheet); } catch (e) { /* 按失败不阻断 */ }
        const name = resolveFieldNameAt(row, col);
        if (!name) { console.warn('[setFieldOnlyShow] 未找到字段'); return; }
        const cur = findBaseMetaByName(name)?.fieldAttr;
        if (cur !== 2 && cur !== 3) {
          console.warn('[setFieldOnlyShow] 仅可编辑/必填字段可设置禁止手工编辑，当前 attr=' + cur);
          return;
        }
        writeFieldAttrByName(name, cur as number, on);
      };

      // 按字段名直接设置（供属性面板回调，免坐标解析）
      const setFieldAttrByName = (name: string, attrValue: number) => {
        if (!name) return;
        const finalAttr = normalizeFieldAttr(findBaseMetaByName(name), attrValue);
        writeFieldAttrByName(name, finalAttr);
      };
      const setFieldOnlyShowByName = (name: string, on: boolean) => {
        if (!name) return;
        const cur = findBaseMetaByName(name)?.fieldAttr;
        if (cur !== 2 && cur !== 3) return;
        writeFieldAttrByName(name, cur as number, on);
      };

      // 获取当前选中单元格
      const getSelection = () => {
        try {
          // 用缓存的活动表，避免命令执行回调里再调 getActiveSheet() 触发 redi 循环依赖
          const sheet = sheetRef.current;
          let selection: any = null;
          try { selection = sheet.getSelection(); } catch { /* 命令执行中 getSelection 成环，返回 null */ }
          if (!selection) return null;
          const currentCell = selection.getCurrentCell();
          if (!currentCell) return null;
          return {
            row: currentCell.actualRow,
            col: currentCell.actualColumn,
          };
        } catch (e) {
          console.warn('[getSelection] 获取选中单元格失败:', e);
        }
        return null;
      };

      // 清空单元格
      const clearCell = (row: number, col: number) => {
        // 用缓存的活动表，避免命令执行回调（univer-cell-clear 事件）里再调 getActiveSheet() 触发 redi 循环依赖
      const sheet: any = sheetRef.current;
        // 定位字段元数据：**只认本格自身**（lookupExactCellMeta）。
        // 早期实现用 lookupCellMeta（含 ±1行/±3列 邻近回退），会把普通格吸附到相邻字段格 →
        // 清空的不是用户右键的那一格（表现为「清空不生效」）且误删邻字段。
        const meta: any = lookupExactCellMeta(row, col);
        const hitRow = row;
        const hitCol = col;
        const hasFieldMeta = !!(meta && (meta as any).fieldId !== undefined && (meta as any).fieldId !== null && (meta as any).fieldId !== '');
        if (hasFieldMeta) {
          // ★ 只移除**本格**的元数据，**保留同字段的标签格**：
          //   「清空单元格」只应影响被操作的那一格；标签是表格式样里的独立文本，
          //   清空字段格不应把旁边的标签一起删掉。
          //   removeSingleCellMeta 只打本格类型的墓碑 → 刷新后标签仍能从持久化布局恢复。
          removeSingleCellMeta(`${hitRow}_${hitCol}`, meta);
        }
        // 清本格的值与样式（字段格 / 标签格 / 普通格 一视同仁）
        const range = sheet?.getRange?.(hitRow, hitCol);
        if (range) {
          range.setValue?.('');
          // 清除锁定样式，避免删除字段后残留灰底
          try {
            if (hasFieldMeta) {
              range.setBackgroundColor?.('');
              range.setFontColor?.('');
            } else {
              // 普通格清空后同样恢复无底色，避免白底盖住 Univer 网格线。
              range.setBackgroundColor?.('');
              range.setFontColor?.('#000000');
            }
          } catch (e) {
            console.warn('清除单元格样式失败:', e);
          }
        }
        if (!hasFieldMeta) delete cellFieldMetaMap.current[`${hitRow}_${hitCol}`];
        // 公式配置 / 样式来源也一并清掉，避免保存后公式或样式复活
        clearCustomCellState(hitRow, hitCol);
        // 实时广播：字段格被清空 → 该字段应从「已放置」集合消失（面板置灰解除，可重新拖入）
        notifyFieldsChanged();
        // 同步布局：saveLayoutData 内部会 onLayoutChange（含清空场景），
        // 确保面板 usedFieldKeys 刷新（可重新拖入）且清空结果可被保存
        // 延迟到命令执行结束后保存：清空单元格常在 onCommandExecuted(auto-clear-content) 中触发，
        // 命令执行期间 sheet.getRange 会触发 redi 循环依赖(FRange)，导致整表被跳过、写出空布局清空状态。
        setTimeout(() => {
          try {
            saveLayoutData();
          } catch (e) {
            console.warn('[clearCell] 同步布局失败:', e);
          }
        }, 0);
      };

      // ── 撤销/重做：订阅 IUndoRedoService.undoRedoStatus$，实时广播栈状态 ──
      // 这样无论走按钮还是快捷键（Univer 内置 Ctrl+Z / Ctrl+Y），只要撤销/重做栈变化，
      // 字段面板的撤销/重做按钮就能在「可用(黑)/禁用(灰)」间即时切换；
      // 字段面板的拖入/清空等操作若产生撤销记录，按钮也会同步变化。
      const univerInst = univerRef.current;
      let undoRedoSub: { unsubscribe: () => void } | null = null;
      if (univerInst && typeof (univerInst as any).__getInjector === 'function') {
        try {
          const injector = (univerInst as any).__getInjector();
          // 必须用标识符「对象」：redi 按标识符的对象身份索引依赖，用字符串 id 查不到注册项
          // （抛 QuantityCheckError: Expect 1 dependency item(s) for id "univer.undo-redo.service" but get 0），
          // 该服务在核心注入器中确实已注册（lazy: true），只是字符串键匹配不上。
          let undoRedoSvc: any = null;
          try {
            undoRedoSvc = injector.get?.(IUndoRedoService as any);
          } catch (e) {
            try { undoRedoSvc = injector.get?.('univer.undo-redo.service' as any); } catch { /* 忽略 */ }
          }
          if (undoRedoSvc && undoRedoSvc.undoRedoStatus$) {
            const emitStatus = (s: any) => {
              const detail = {
                canUndo: (s?.undos || 0) > 0,
                canRedo: (s?.redos || 0) > 0,
                undos: s?.undos || 0,
                redos: s?.redos || 0,
              };
              (window as any).__univerUndoRedoStatus = detail;
              window.dispatchEvent(new CustomEvent('univer-undoredo-status', { detail }));
            };
            undoRedoSub = undoRedoSvc.undoRedoStatus$.subscribe(emitStatus);
          }
        } catch (e) {
          console.warn('[UndoRedo] 获取 undo/redo 状态服务失败:', e);
        }
      }

      // ── 格式 / 插入 工具条 API（基于 Facade FWorksheet / FRange）──
      // 当前选区（Facade 无选区时返回 null，调用方据此提示用户先选单元格）
      const getActiveRangeSafely = (): any => {
        try {
          return (sheetRef.current as any)?.getActiveRange?.() || null;
        } catch (e) {
          return null;
        }
      };

      // 对选区应用样式：action = bold/italic/underline/align/valign/bg/color/fontSize/wrap
      const applyRangeFormat = (action: string, value?: any): boolean => {
        const range = getActiveRangeSafely();
        if (!range) return false;
        try {
          switch (action) {
            case 'bold': range.setFontWeight?.(value ? 'bold' : 'normal'); break;
            case 'italic': range.setFontStyle?.(value ? 'italic' : 'normal'); break;
            case 'underline': range.setUnderline?.(value ? 1 : 0); break;
            case 'align': {
              // Facade 的 setHorizontalAlignment 只接受 'left' | 'center' | 'normal'
              // （Univer 怪异命名：右按字符串是 'normal'），UI 侧习惯用 'right'，此处归一化。
              const alignMap: Record<string, string> = { left: 'left', center: 'center', right: 'normal' };
              range.setHorizontalAlignment?.(alignMap[String(value)] ?? value);
              break;
            }
            case 'valign': range.setVerticalAlignment?.(value); break;
            case 'bg': range.setBackground?.(value || '#ffffff'); break;
            case 'color': range.setFontColor?.(value || '#000000'); break;
            case 'fontSize': range.setFontSize?.(Number(value) || null); break;
            case 'wrap': range.setWrap?.(!!value); break;
            default: return false;
          }
          return true;
        } catch (e) {
          console.warn('[Format] 应用样式失败:', action, e);
          return false;
        }
      };

      /**
       * 区域样式入口：单个单元格按 1×1 区域处理；范围取当前活动选区；
       * sheet/detail 作用于整个当前画布（明细表子画布的 detail 即该明细表）。
       * 样式写入 Univer cell.s / rowData / columnData，并标记 styleSource，保存后预览同源还原。
       */
      const applyAreaStyle = (config: AreaStyleConfig, scope: AreaStyleScope = 'range'): boolean => {
        if (!config || typeof config !== 'object') return false;
        const sheet: any = sheetRef.current;
        if (!sheet) return false;

        let bounds: { startRow: number; startColumn: number; endRow: number; endColumn: number } | null = null;
        try {
          const selection: any = sheet.getSelection?.();
          const active: any = selection?.getActiveRange?.();
          const current: any = selection?.getCurrentCell?.();
          const startRow = Number(active?.getRow?.() ?? current?.actualRow ?? current?.row);
          const startColumn = Number(active?.getColumn?.() ?? current?.actualColumn ?? current?.col);
          if (!Number.isFinite(startRow) || !Number.isFinite(startColumn) || startRow < 0 || startColumn < 0) {
            return false;
          }
          const activeHeight = Number(active?.getHeight?.() ?? 1);
          const activeWidth = Number(active?.getWidth?.() ?? 1);
          // Univer 单格选区 getActiveRange() 可能给出 width=0 的非法尺寸，按 1×1 兜底
          const hasActiveSize = activeHeight >= 1 && activeWidth >= 1;
          let endRow = scope === 'cell' || !hasActiveSize ? startRow : startRow + activeHeight - 1;
          let endColumn = scope === 'cell' || !hasActiveSize ? startColumn : startColumn + activeWidth - 1;

          if (scope === 'sheet' || scope === 'detail') {
            const maxRows = Number(sheet.getMaxRows?.() ?? 0);
            const maxColumns = Number(sheet.getMaxColumns?.() ?? 0);
            if (maxRows > 0 && maxColumns > 0) {
              bounds = { startRow: 0, startColumn: 0, endRow: maxRows - 1, endColumn: maxColumns - 1 };
            } else {
              bounds = { startRow: 0, startColumn: 0, endRow, endColumn };
            }
          } else {
            bounds = { startRow, startColumn, endRow, endColumn };
          }
        } catch (e) {
          console.warn('[AreaStyle] 读取选区失败:', e);
          return false;
        }
        if (!bounds) return false;
        const { startRow, startColumn, endRow, endColumn } = bounds;

        const safe = (fn: () => void) => {
          try { fn(); } catch (e) { console.warn('[AreaStyle] 单项样式写入失败:', e); }
        };
        let range: any = null;
        try {
          range = sheet.getRange(startRow, startColumn, endRow - startRow + 1, endColumn - startColumn + 1);
        } catch (e) {
          console.warn('[AreaStyle] 获取区域失败:', e);
          return false;
        }

        // 字体 / 颜色 / 按：逐项应用，未提供的项保持原样
        if (config.backgroundColor !== undefined) {
          safe(() => range.setBackgroundColor(config.backgroundColor || '#ffffff'));
        }
        if (config.fontFamily !== undefined) safe(() => range.setFontFamily(config.fontFamily || null));
        if (config.fontSize !== undefined) safe(() => range.setFontSize(config.fontSize == null ? null : Number(config.fontSize)));
        if (config.fontColor !== undefined) safe(() => range.setFontColor(config.fontColor || '#000000'));
        if (config.bold !== undefined) safe(() => range.setFontWeight(config.bold ? 'bold' : 'normal'));
        if (config.italic !== undefined) safe(() => range.setFontStyle(config.italic ? 'italic' : 'normal'));
        // Facade 的 setFontLine 一次只能设一种线；用底层私有 setter 让下划线与删除线可并存
        if (config.underline !== undefined) {
          const setUnderline = (range as any)._setFontUnderline;
          if (typeof setUnderline === 'function') {
            safe(() => setUnderline.call(range, config.underline ? { s: 1 } : { s: 0 }));
          } else if (config.underline) {
            safe(() => range.setFontLine?.('underline'));
          }
        }
        if (config.strike !== undefined) {
          const setStrike = (range as any)._setFontStrikethrough;
          if (typeof setStrike === 'function') {
            safe(() => setStrike.call(range, config.strike ? { s: 1 } : { s: 0 }));
          } else if (config.strike) {
            safe(() => range.setFontLine?.('line-through'));
          } else if (config.underline === undefined) {
            safe(() => range.setFontLine?.('none'));
          }
        }
        if (config.horizontalAlign !== undefined) {
          const alignMap: Record<string, string> = { left: 'left', center: 'center', right: 'normal' };
          const ha = config.horizontalAlign;
          const facadeAlign = ha == null ? 'left' : (alignMap[ha] || 'left');
          safe(() => range.setHorizontalAlignment(facadeAlign));
        }
        if (config.verticalAlign !== undefined) {
          safe(() => range.setVerticalAlignment(config.verticalAlign || 'top'));
        }
        if (config.wrap !== undefined) safe(() => range.setWrap?.(!!config.wrap));

        // 边框：Facade 支持 all/outside/top/right/bottom/left/none
        if (config.border) {
          const border = config.border;
          const style = toUniverBorderStyle(border.style ?? 1);
          const color = border.color || '#000000';
          const preset = border.preset || 'custom';
          if (preset === 'none') {
            safe(() => range.setBorder('none', 0, color));
          } else if (preset === 'all' || preset === 'outside') {
            safe(() => range.setBorder(preset, style, color));
          } else {
            ([['top', 'top'], ['right', 'right'], ['bottom', 'bottom'], ['left', 'left']] as [string, string][])
              .forEach(([key, type]) => {
                if (border[key as keyof typeof border]) safe(() => range.setBorder(type, style, color));
              });
          }
        }

        // 行高 / 列宽：按范围逐行逐列设置
        if (typeof config.rowHeight === 'number') {
          for (let r = startRow; r <= endRow; r++) {
            const row = r;
            safe(() => sheet.setRowHeight(row, config.rowHeight as number));
          }
        }
        if (typeof config.columnWidth === 'number') {
          for (let c = startColumn; c <= endColumn; c++) {
            const col = c;
            safe(() => sheet.setColumnWidth(col, config.columnWidth as number));
          }
        }

        // 标记样式来源：空白格也需在 saveLayoutData 中保留；合并区被覆盖格不重复标记
        const source: StyleSource = {};
        if (config.backgroundColor !== undefined) source.bg = 'user';
        if (config.fontColor !== undefined) source.color = 'user';
        if (
          config.fontFamily !== undefined || config.fontSize !== undefined || config.bold !== undefined ||
          config.italic !== undefined || config.underline !== undefined || config.strike !== undefined
        ) source.font = 'user';
        if (
          config.horizontalAlign !== undefined || config.verticalAlign !== undefined || config.wrap !== undefined
        ) source.align = 'user';
        if (config.border) source.border = 'user';
        if (config.rowHeight !== undefined || config.columnWidth !== undefined) source.size = 'user';
        if (Object.keys(source).length > 0) {
          let mergeRanges: any[] = [];
          try {
            mergeRanges = typeof sheet.getMergeData === 'function' ? (sheet.getMergeData() || []) : [];
          } catch { /* 合并信息读取失败不影响样式 */ }
          const isCovered = (r: number, c: number) => mergeRanges.some((m: any) => {
            const mr = typeof m.getRange === 'function' ? m.getRange() : (m._range || m);
            if (!mr) return false;
            const sr = Number(mr.startRow);
            const sc = Number(mr.startColumn);
            const er = Number(mr.endRow);
            const ec = Number(mr.endColumn);
            return r >= sr && r <= er && c >= sc && c <= ec && !(r === sr && c === sc);
          });
          for (let r = startRow; r <= endRow; r++) {
            for (let c = startColumn; c <= endColumn; c++) {
              if (isCovered(r, c)) continue;
              const key = `${r}_${c}`;
              styleSourceRef.current[key] = { ...(styleSourceRef.current[key] || {}), ...source };
              userStyledCellsRef.current.add(key);
            }
          }
        }

        // 一次批量操作只保存一次、只通知一次左侧预览刷新
        setTimeout(() => {
          try { saveLayoutData(); } catch (e) { console.warn('[AreaStyle] 保存布局失败:', e); }
          window.dispatchEvent(new CustomEvent('excel-designer-operation-complete', {
            detail: { source: 'areaStyle', scope, bounds },
          }));
        }, 0);
        return true;
      };

      // 合并 / 取消合并单元格
      const mergeSelection = (): boolean => {
        const range = getActiveRangeSafely();
        if (!range) return false;
        try { range.merge?.(); return true; } catch (e) { console.warn('[Merge] 失败:', e); return false; }
      };
      const unmergeSelection = (): boolean => {
        const range = getActiveRangeSafely();
        if (!range) return false;
        try { range.breakApart?.(); return true; } catch (e) { console.warn('[Unmerge] 失败:', e); return false; }
      };

      // 插入 / 删除 行列：以当前活动单元格（或右键命中格）为准
      const rowColOp = (op: 'insertRow' | 'insertCol' | 'removeRow' | 'removeCol'): boolean => {
        try {
          const sheet: any = sheetRef.current;
          if (!sheet) return false;
          const sel: any = typeof getSelection === 'function' ? getSelection() : null;
          const row = Number(sel?.row ?? rightClickCellRef.current?.row ?? 0);
          const col = Number(sel?.col ?? rightClickCellRef.current?.col ?? 0);
          switch (op) {
            case 'insertRow': sheet.insertRowBefore?.(row); break;
            case 'insertCol':
              if (typeof sheet.insertColumnBefore === 'function') sheet.insertColumnBefore(col);
              else sheet.insertColumnAfter?.(col);
              break;
            case 'removeRow': sheet.deleteRow?.(row); break;
            case 'removeCol': sheet.deleteColumn?.(col); break;
            default: return false;
          }
          // 行列结构性变更会重排字段元数据坐标，延迟保存确保持久化
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[RowCol] 操作失败:', op, e);
          return false;
        }
      };

      // ── 插入「元素」格 ──
      // 按扩展控件模型：dataobj.ecs[cellid] = { etype, jsonparam }
      // 这里以单元格元数据落位：cellType='element' + elementType（≈etype）+ elementConfig（≈jsonparam）
      // 注：代码块已是「布局级」能力（整份表单一份可执行脚本，存 layout_config），不再作为单元格元素插入。
      // 图标/名称统一取模块顶部 import 的 ELEMENT_META（elementSchema 单一来源），不再本地复制。
      const getActiveCellPos = (): { row: number; col: number } => {
        const sel: any = typeof getSelection === 'function' ? getSelection() : null;
        return {
          row: Number(sel?.row ?? rightClickCellRef.current?.row ?? 0),
          col: Number(sel?.col ?? rightClickCellRef.current?.col ?? 0),
        };
      };

      const insertElement = (type: string, config?: Record<string, any>): boolean => {
        try {
          const sheet = sheetRef.current;
          if (!sheet) return false;
          const { row, col } = getActiveCellPos();
          const def = ELEMENT_META[type] || { icon: '📦', label: type };
          const meta: any = {
            fieldId: `element_${type}_${row}_${col}`,
            fieldName: '',
            fieldLabel: def.label,
            fieldType: 'label',
            cellType: 'element',
            elementType: type,
            elementConfig: config || {},
            required: false,
            readonly: false,
          };
          // 显示文本由 setCellField → getCellDisplayValue → buildElementDisplay 统一生成，
          // 不再单独 setValue 覆盖，避免插入/加载两处写法不一致导致保存后丢图标。
          setCellField(workbookRef.current, sheet, row, col, meta);
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[InsertElement] 失败:', e);
          return false;
        }
      };

      // 元素格属性回写：合并 patch 进 elementConfig，刷新单元格并保存。
      // 属性面板「选中元素格 → 改属性」的落地点；与 insertElement 同源写入 cellType='element'。
      const setElementConfig = (row: number, col: number, patch: Record<string, any>): boolean => {
        try {
          const sheet = sheetRef.current;
          if (!sheet) return false;
          const existing: any = getCellFieldMeta(row, col);
          if (!existing || existing.cellType !== 'element') return false;
          const nextConfig = { ...(existing.elementConfig || {}), ...patch };
          const meta: any = { ...existing, elementConfig: nextConfig };
          setCellField(workbookRef.current, sheet, row, col, meta);
          // setCellField 会按新的 elementConfig 重建显示值（图标 名称：内容），
          // 因此双击弹窗 / 属性面板改配置后，画布内容也会同步刷新。
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[SetElementConfig] 失败:', e);
          return false;
        }
      };

      // ── 公式格 API（按插入公式弹框）─────────────────────────────
      // 统一走 CustomEvent 桥接：由 ExcelDesign 承载弹框，网格只负责读写数据。
      const getFormulaCellPos = (): { row: number; col: number } => {
        const { row, col } = getActiveCellPos();
        return { row: Number(row) || 0, col: Number(col) || 0 };
      };

      /**
       * 读取公式格：表达式 + 配置（供弹框回显 / 属性面板）
       *
       * 一格多公式：list 为该格全部公式配置（index 0 = 主公式，其表达式即 cell.f）。
       */
      const getCellFormulaCfg = (
        row: number,
        col: number,
      ): { expr: string; cfg: FormulaConfig; list: FormulaConfig[] } | null => {
        const sheet: any = sheetRef.current;
        if (!sheet) return null;
        const key = `${row}_${col}`;
        let expr = '';
        let cellValue: any;
        try {
          const matrix = sheet._worksheet?.getCellMatrix?.();
          const cd = matrix ? matrix.getValue(row, col) : null;
          cellValue = cd?.v;
          const f = cd?.f ? String(cd.f) : '';
          expr = f ? (f.startsWith('=') ? f : `=${f}`) : '';
          if (!expr) {
            // 设计态公式格用前导单引号强制文本显示，回读时去掉引号还原原始表达式
            const text = typeof cellValue === 'string' && cellValue.startsWith("'")
              ? cellValue.slice(1)
              : cellValue;
            if (typeof text === 'string' && text.startsWith('=')) expr = text;
          }
        } catch { /* ignore */ }
        let list = formulaCfgMapRef.current[key] || [];
        // 兜底：单元格已被清空但公式配置残留（某些清除分支不经过 set-range-values）→ 视为已删除
        if (!expr && (cellValue === null || cellValue === undefined || cellValue === '') && list.length) {
          delete formulaCfgMapRef.current[key];
          list = [];
        }
        if (!expr && !list.length) return null;
        const cfg = list[0] || {};
        return {
          expr: expr || String(cfg.expr || '').trim() || '=',
          cfg: { ...cfg },
          list: list.map((c) => ({ ...c })),
        };
      };

      /**
       * 保存公式弹框（单条入口）：写入 Univer 公式 + 首条配置，并触发布局保存。
       * 一格多公式请用 {@link setCellFormulaList}。
       */
      const setCellFormula = (row: number, col: number, expr: string, cfg?: any): boolean => {
        try {
          const sheet: any = sheetRef.current;
          if (!sheet) return false;
          const key = `${row}_${col}`;
          const range: any = sheet.getRange(row, col, 1, 1);
          const formula = String(expr || '').trim();
          const sourceMeta = getCellFieldMeta(row, col);
          const isFieldCell = sourceMeta?.cellType === 'field';
          // 字段格上插入公式：保留字段占位符（显示（fx）），不能覆盖成 ƒx 公式
          if (!isFieldCell) range?.setValue?.(toDesignerFormulaDisplay(formula));
          const patch = { ...(cfg || {}) };
          if (isFieldCell && sourceMeta?.fieldName) patch.sourceField = sourceMeta.fieldName;
          const prev = formulaCfgMapRef.current[key] || [];
          const list = prev.length ? [...prev] : [{}];
          const oldFields = formulaFieldNames(list[0] || {});
          list[0] = normalizeFormulaConfigDests(
            { ...(list[0] || {}), ...patch, expr: formula },
            isFieldCell ? sourceMeta?.fieldName : undefined,
          );
          formulaCfgMapRef.current[key] = list;
          oldFields.forEach((name) => refreshFormulaTargetDisplay(name));
          getFormulaDestFields(list[0]).forEach((name) => {
            refreshFormulaTargetDisplay(name);
            if (!isFieldCell) autoPlaceFormulaTargetField(row, col, name);
          });
          if (isFieldCell && sourceMeta?.fieldName) refreshFormulaTargetDisplay(String(sourceMeta.fieldName));
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[SetCellFormula] 失败:', e);
          return false;
        }
      };

      /**
       * 保存公式列表（一格多公式，按workflow_formula_htmllayout）：
       * 首条为主公式 → 写入 Univer 公式（cell.f）；其余条表达式冗余在配置里（formulaCfgs[i].expr）。
       */
      const setCellFormulaList = (row: number, col: number, list: FormulaConfig[]): boolean => {
        try {
          const sheet: any = sheetRef.current;
          if (!sheet) return false;
          const key = `${row}_${col}`;
          const sourceMeta = getCellFieldMeta(row, col);
          const isFieldCell = sourceMeta?.cellType === 'field';
          const clean = (list || [])
            .filter((c) => c && (
              String(c.expr || '').trim() || c.name || getFormulaDestRefs(c).length
            ))
            .map((c) => normalizeFormulaConfigDests({
              ...c,
              // 公式格所在字段（目标字段不同也要在本格显示（fx））
              sourceField: isFieldCell && sourceMeta?.fieldName ? sourceMeta.fieldName : (c as any).sourceField,
              expr: String(c.expr || '').trim(),
            }, isFieldCell ? sourceMeta?.fieldName : undefined));
          if (!clean.length) return clearCellFormula(row, col);
          const range: any = sheet.getRange(row, col, 1, 1);
          const mainExpr = String(clean[0]?.expr || '').trim();
          // 字段格保留字段占位符，不能覆盖成 ƒx 公式
          if (mainExpr && !isFieldCell) {
            range?.setValue?.(toDesignerFormulaDisplay(mainExpr));
          }
          const oldFields = (formulaCfgMapRef.current[key] || []).flatMap(formulaFieldNames);
          formulaCfgMapRef.current[key] = clean;
          oldFields.forEach((name) => refreshFormulaTargetDisplay(name));
          clean.forEach((c) => {
            formulaFieldNames(c).forEach((name) => refreshFormulaTargetDisplay(name));
            getFormulaDestFields(c).forEach((name) => {
              if (!isFieldCell) autoPlaceFormulaTargetField(row, col, name);
            });
          });
          // 公式所在字段格本身也要刷新为（fx）
          if (isFieldCell && sourceMeta?.fieldName) refreshFormulaTargetDisplay(String(sourceMeta.fieldName));
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[SetCellFormulaList] 失败:', e);
          return false;
        }
      };

      /** 增量更新公式配置（属性面板 / 弹框局部保存共用）：只改首条（主公式）配置 */
      const setCellFormulaCfg = (row: number, col: number, patch: Record<string, any>): boolean => {
        try {
          const key = `${row}_${col}`;
          const cur = getCellFormulaCfg(row, col);
          if (!cur) return false;
          const sourceMeta = getCellFieldMeta(row, col);
          const isFieldCell = sourceMeta?.cellType === 'field';
          const list = cur.list.length ? cur.list.map((c) => ({ ...c })) : [{}];
          const oldFields = formulaFieldNames(list[0] || {});
          list[0] = normalizeFormulaConfigDests(
            { ...(list[0] || {}), ...(patch || {}), sourceField: isFieldCell && sourceMeta?.fieldName ? sourceMeta.fieldName : (patch as any)?.sourceField },
            isFieldCell ? sourceMeta?.fieldName : undefined,
          );
          formulaCfgMapRef.current[key] = list;
          oldFields.forEach((name) => refreshFormulaTargetDisplay(name));
          formulaFieldNames(list[0]).forEach((name) => refreshFormulaTargetDisplay(name));
          getFormulaDestFields(list[0]).forEach((name) => {
            if (!isFieldCell) autoPlaceFormulaTargetField(row, col, name);
          });
          if (isFieldCell && sourceMeta?.fieldName) refreshFormulaTargetDisplay(String(sourceMeta.fieldName));
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[SetCellFormulaCfg] 失败:', e);
          return false;
        }
      };

      /** 清除公式格：清掉内容 + 配置 */
      const clearCellFormula = (row: number, col: number): boolean => {
        try {
          const sheet: any = sheetRef.current;
          if (!sheet) return false;
          sheet.getRange(row, col, 1, 1)?.setValue?.('');
          const key = `${row}_${col}`;
          const oldFields = (formulaCfgMapRef.current[key] || []).flatMap(formulaFieldNames);
          delete formulaCfgMapRef.current[key];
          oldFields.forEach((name) => refreshFormulaTargetDisplay(name));
          setTimeout(() => { try { saveLayoutData(); } catch (e) { /* ignore */ } }, 0);
          return true;
        } catch (e) {
          console.warn('[ClearCellFormula] 失败:', e);
          return false;
        }
      };

      /** 弹框「数据」面板字段：扫描布局里已放置的字段（含主表/明细表/标签页 scope） */
      const getFormulaFields = (): Array<{ label: string; value: string; scope: string }> => {
        const out: Array<{ label: string; value: string; scope: string }> = [];
        const seen = new Set<string>();
        const push = (name: string, label: string, scope: string) => {
          if (!name || seen.has(`${scope}_${name}`)) return;
          seen.add(`${scope}_${name}`);
          out.push({ label: label || name, value: name, scope });
        };
        try {
          const data: any = layoutDataRef.current;
          const scan = (cellData: any, scope: string) => {
            Object.entries(cellData || {}).forEach(([, rowData]: [string, any]) => {
              Object.entries(rowData || {}).forEach(([, cell]: [string, any]) => {
                const fm = (cell as any)?.fieldMeta;
                if (fm?.cellType === 'field' && fm?.fieldName) push(String(fm.fieldName), String(fm.fieldLabel || fm.fieldName), scope);
              });
            });
          };
          // 两种布局形态：标准 {sheets:{sheet1:{cellData}}} 与 parentData {cellData}
          const resolve = (d: any): any => {
            if (!d) return null;
            if (d.cellData) return d.cellData;
            const sheets = d.sheets || d.Sheet1?.sheets;
            const first = sheets && Object.values(sheets)[0] as any;
            return first?.cellData || null;
          };
          scan(resolve(data), '主表');
          Object.entries(data?.detailTables || {}).forEach(([k, v]: [string, any]) => scan(resolve(v), `明细表${k}`));
          Object.entries(data?.tabTables || {}).forEach(([k, v]: [string, any]) => scan(resolve(v), `标签页${k}`));
        } catch (e) {
          console.warn('[GetFormulaFields] 失败:', e);
        }
        return out;
      };

      /** 按字段名反查公式配置：目标字段格本身没有配置时，仍能打开对应的公式弹框 */
      const findFormulaCfgByFieldName = (fieldName: string) => {
        const name = normalizeFormulaFieldName(fieldName);
        if (!name) return null;
        for (const [key, list] of Object.entries(formulaCfgMapRef.current || {})) {
          if (!list?.length) continue;
          const hit = list.some((c) => formulaFieldNames(c).includes(name));
          if (!hit) continue;
          const [r, c] = key.split('_').map(Number);
          if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
          const cur = getCellFormulaCfg(r, c);
          if (cur) return { row: r, col: c, ...cur };
        }
        return null;
      };

      /** 插入公式：不再直接写 '='，改为请求打开 既有规范 风格公式弹框 */
      const insertFormula = (): boolean => {
        try {
          const { row, col } = getFormulaCellPos();
          const cur = getCellFormulaCfg(row, col);
          const fieldMeta = getCellFieldMeta(row, col);
          // 标签格只是字段的说明文字，不承载值/公式：禁止在标签格上插入公式
          if (fieldMeta?.cellType === 'label') {
            message.warning('标签格不能插入公式，请选择字段格或普通单元格。');
            return false;
          }
          // 当前格有配置 → 编辑它；只是目标字段格 → 反查并编辑真正承载配置的公式格
          const found = cur
            ? { row, col, ...cur }
            : (fieldMeta?.cellType === 'field' && fieldMeta.fieldName
              ? findFormulaCfgByFieldName(fieldMeta.fieldName)
              : null);
          // 在字段格上新建公式：默认把当前字段作为结果写入目标
          let baseCfg = { ...(cur?.cfg || {}) };
          if (!found && fieldMeta?.cellType === 'field' && fieldMeta.fieldName) {
            const currentScope = isDetailCanvas && Number(detailTableFilterIdx) > 0
              ? `dt${detailTableFilterIdx}` : 'main';
            const currentRef = `${currentScope}::${fieldMeta.fieldName}`;
            const refs = getFormulaDestRefs(baseCfg);
            const hasRef = refs.some((r) => {
              const parsed = parseFormulaFieldRef(r);
              return parsed.name === fieldMeta.fieldName && parsed.scope === currentScope;
            });
            baseCfg = normalizeFormulaConfigDests(
              { ...baseCfg, destFieldRefs: hasRef ? refs : [currentRef, ...refs] },
              fieldMeta.fieldName,
            );
          }
          window.dispatchEvent(new CustomEvent('excel-formula-dialog-open', {
            detail: {
              row: found?.row ?? row,
              col: found?.col ?? col,
              expr: found?.expr ?? cur?.expr ?? '=',
              cfg: found?.cfg ?? baseCfg,
              list: found?.list ?? cur?.list ?? [],
            },
          }));
          return true;
        } catch (e) {
          console.warn('[InsertFormula] 失败:', e);
          return false;
        }
      };

      const univerExcelGridApi = {
        saveLayoutData,
        loadLayoutData,
        applyRangeFormat,
        applyAreaStyle,
        mergeSelection,
        unmergeSelection,
        rowColOp,
        insertElement,
        insertFormula,
        getCellFormulaCfg,
        findFormulaCfgByFieldName,
        /**
         * 跨画布反查公式配置：主画布公式的目标字段可能位于明细表/页签，
         * 子画布自己的配置表里没有该配置，需从激活实例栈里找到真正承载公式的画布。
         */
        findFormulaCfgAcrossCanvases: (fieldName: string) => {
          const name = normalizeFormulaFieldName(fieldName);
          if (!name) return null;
          for (const inst of [...__univerActiveStack].reverse()) {
            const map = inst?.formulaCfgMapRef?.current as Record<string, any[]> | undefined;
            if (!map) continue;
            for (const [key, list] of Object.entries(map)) {
              if (!list?.length || !list.some((c: any) => formulaFieldNames(c).includes(name))) continue;
              const [r, c] = key.split('_').map(Number);
              if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
              const cur = inst.gridApi?.getCellFormulaCfg?.(r, c);
              if (cur) return { row: r, col: c, ...cur, gridApi: inst.gridApi };
            }
          }
          return null;
        },
        setCellFormula,
        setCellFormulaList,
        setCellFormulaCfg,
        clearCellFormula,
        getFormulaFields,
        setElementConfig,
        handleFieldDrop,
        getCellFieldMeta,
        getContextCell: () => rightClickCellRef.current,  // 右键命中的单元格（工具栏无选区时回退用）
        getWorkbook: () => workbook,  // 返回 FWorkbook
        getActiveSheet: () => sheetRef.current,  // 返回 FWorksheet（用缓存避免命令执行中 redi 循环依赖）
        isDetailCanvas: !!isDetailCanvas, // 当前实例是否为明细表/页签子画布
        getWorkbookId: () => workbookRef.current?.getUnitId?.(),
        setFieldAttr,  // 按坐标设置字段属性
        setFieldAttrByName,      // 按字段名设置字段属性（供属性面板回调）
        setFieldOnlyShow,        // 按坐标切换禁止手工编辑
        setFieldOnlyShowByName,  // 按字段名切换禁止手工编辑
        getSelection,  // 获取选中单元格
        clearCell,     // 清空单元格
   // 按字段整字段删除（供「表单结构」面板调用）：移除标签格+字段格元数据、
   // 清除属性底色并把格子还原为初始外观，字段回到左侧面板可再次拖入。
   removeFieldById: (fieldId: string, fieldName?: string) => removeFieldCompletely(fieldId, fieldName),
        // 在主表画布插入「明细表标记」格（cellType=detailTableMarker），并返回是否成功
        insertDetailMarker,
        // 当前已放置字段的 key 集合：供父组件轮询兜底，
        // 使「删除字段后面板置灰刷新」不依赖事件链路是否通畅
        getUsedFieldKeys: collectUsedFieldKeys,
        // 撤销：执行 Univer 内置 UndoCommand（'univer.command.undo'）
        undo: () => {
          try {
            const inj = univerRef.current?.__getInjector?.();
            // 同上：redi 需标识符对象，字符串 id 会查不到（撤销/重做此前是静默失效的）
            let cs: any = null;
            try {
              cs = inj?.get?.(ICommandService as any);
            } catch (e) {
              cs = inj?.get?.('univer.core.command-service' as any);
            }
            return cs?.executeCommand?.('univer.command.undo');
          } catch (e) {
            console.warn('[Undo] 执行失败:', e);
          }
        },
        // 重做：执行 Univer 内置 RedoCommand（'univer.command.redo'）
        redo: () => {
          try {
            const inj = univerRef.current?.__getInjector?.();
            // 同上：redi 需标识符对象，字符串 id 会查不到（撤销/重做此前是静默失效的）
            let cs: any = null;
            try {
              cs = inj?.get?.(ICommandService as any);
            } catch (e) {
              cs = inj?.get?.('univer.core.command-service' as any);
            }
            return cs?.executeCommand?.('univer.command.redo');
          } catch (e) {
            console.warn('[Redo] 执行失败:', e);
          }
        },
        // 供父组件轮询兜底：读取最近一次 undo/redo 栈状态
        getUndoRedoStatus: () =>
          (window as any).__univerUndoRedoStatus || { canUndo: false, canRedo: false, undos: 0, redos: 0 },
      };

      // ── 把本实例纳入「激活实例栈」并为本实例注册自定义 ribbon ──
      // 必须放在这里：univerExcelGridApi 是本 useEffect 的局部对象，init 的 useEffect
      // 引用不到（曾因此 ReferenceError 被吞，导致子画布没有自定义 ribbon）。
      // 本 useEffect 在 workbook 就绪后执行且可能因依赖变化重跑，故用 activeInstRef 保证只入栈一次。
      if (!activeInstRef.current) {
        try {
          const inj = (univerRef.current as any)?.__getInjector?.();
          const instObj: any = {
            fUniver: fUniverRef.current,
            gridApi: univerExcelGridApi,
            formulaCfgMapRef,
            mm: inj?.get?.(IMenuManagerService) || (window as any).__univerMenuManager,
            cmd: inj?.get?.(ICommandService) || (window as any).__univerCommandService,
            cm: inj?.get?.(ComponentManager) || (window as any).__univerComponentManager,
            ribbon: inj?.get?.(IRibbonService) || (window as any).__univerRibbonService,
            locale: inj?.get?.(LocaleService) || (window as any).__univerLocaleService,
            clipboard: clipboardServiceRef.current || (window as any).__univerClipboardService,
          };
          __univerActiveStack.push(instObj);
          activeInstRef.current = instObj;
          __applyTopToWindow();
          // 子画布（标签页/明细表）必须自行注册，才能出现「模板/格式/插入/字段属性/明细表」页签；
          // 主画布不传 ribbonOptions，仍由 ExcelDesign 的轮询定时器统一注册。
          if (ribbonOptions) {
            registerDesignerRibbon(ribbonOptions);
          }
        } catch (e) {
          console.warn('[Univer] 激活栈/ribbon 注册失败（不影响画布渲染）:', e);
        }
      } else {
        // 依赖变化重跑：只更新闭包可能变化的 gridApi；若本实例仍是栈顶则刷新 window 全局
        activeInstRef.current.gridApi = univerExcelGridApi;
        if (__univerActiveStack[__univerActiveStack.length - 1] === activeInstRef.current) {
          __applyTopToWindow();
        }
      }

      return () => {
        undoRedoSub?.unsubscribe?.();
      };
    }
  }, [workbook, saveLayoutData, loadLayoutData, handleFieldDrop, getCellFieldMeta, removeFieldCompletely, clearCustomCellState, refreshFormulaTargetDisplay, autoPlaceFormulaTargetField]);

  // ──────────────────────────────────────
  // 监听 layoutData 变化，重新加载布局数据
  // ──────────────────────────────────────
  useEffect(() => {
    if (!workbook || !layoutData) return;

    // 如果正在放置字段，跳过重新加载，避免清空刚放置的内容
    if (isPlacingFieldRef.current) {
      console.log('[Layout] 正在放置字段，跳过重新加载');
      return;
    }

    // 本次变化由本组件保存产生：表格此刻已是最新状态，再 loadLayoutData 会用快照覆盖当前
    // 状态并清空墓碑，使刚删除的字段「复活」（表现为清空后面板永远不变黑，且守护定时器
    // 反复打印「已清空，整字段移除」）。这里直接跳过自身保存引发的回流重载。
    // 用「内容签名」比较（剔除父组件注入的 detailTables / tabTables）而非引用：父组件 handleLayoutChange
    // 会把数据包进 {...data, detailTables, tabTables} 新对象，纯引用比较会失效 → 每次自保存都触发整表重载死循环
    // （重载清单元格又触发保存 → 字段被反复清空/丢失/"多出"，日志表现为 4→3→4→3 振荡）。
    const incomingSig = stableStringify(stripParentInjected(layoutData));
    // 命中任一形状的自保存签名即跳过：saveLayoutData 会以 parentData 与 result 两种形状先后回调，
    // 最终落在 layoutData 上的是后一次（多数调用路径为 result）。
    const selfSavedHit =
      (!!selfSavedSigRef.current && selfSavedSigRef.current === incomingSig) ||
      (!!selfSavedSigAltRef.current && selfSavedSigAltRef.current === incomingSig);
    if (selfSavedHit) {
      console.log('[Layout] 本次变化由本组件保存产生（签名一致），跳过 reload');
      return;
    }

    // 未加载的空 {} 不触发加载：loadLayoutData 会先清空 cellFieldMetaMap 再清空整表，
    // 用「尚未加载」的空对象执行会把已恢复的字段元数据抹掉。
    if (!hasLayoutContent(layoutData)) {
      console.log('[Layout] 布局数据为空（尚未加载），跳过重新加载');
      return;
    }

    console.log('[Layout] layoutData 变化，重新加载', { sheetName, hasCellData: !!(layoutData.sheets || layoutData.cellData) });

    // 支持两种格式（解析逻辑与 Univer 初始化处共用 resolveSheetData）
    const sheetData = resolveSheetData(layoutData);

    if (sheetData) {
      // 使用微延迟确保表格已渲染
      setTimeout(() => {
        // ★ 二次守卫（关键）：本回调是 100ms 前排队的，effect 入口处的 isPlacingFieldRef 检查
        // 已经过时。若这 100ms 内发生了拖放，排队中的重载会用「尚未包含新字段」的旧快照
        // 清空整表并重建 → 刚拖入的字段被抹掉，表现为「拖拽拖不到相应的单元格上」。
        if (isPlacingFieldRef.current) {
          console.log('[Layout] 重载排队期间正在放置字段，放弃本次 reload');
          return;
        }
        loadLayoutData(sheetData, layoutType);
        console.log('[Layout] reload 后 Map keys =', Object.keys(cellFieldMetaMap.current));
      }, 100);
    } else {
      console.log('[Layout] 未找到对应 Sheet 的数据:', { sheetName, availableSheets: layoutData.sheets ? Object.keys(layoutData.sheets) : null });
    }
  }, [layoutData, workbook, sheetName, loadLayoutData]);

  // 组件卸载时清理 hover 定时器
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  // ─────────────────────────────────────────────────────────────────
  // 持续记录鼠标实时位置 + 在右键那一刻（光标精确落在字段格上）用 hitTest 锁定命中格
  // 右键菜单统一走 Univer 原生菜单，这里只在 window 捕获阶段先一步锁定命中格，
  // 避免点击菜单项时鼠标已下移、导致反算偏到其它格子。
  // ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
    };
    const handleContextMenuCapture = (e: MouseEvent) => {
      // 只处理落在 Univer 容器内的右键，避免页面其它区域的右键污染命中格缓存
      const targetEl = e.target as any;
      const inside = !!(containerRef.current && e.target instanceof Node && containerRef.current.contains(e.target));
      console.log('[CtxMenu] 捕获到右键事件:', {
        inside,
        targetTag: targetEl?.tagName,
        targetClass: typeof targetEl?.className === 'string' ? targetEl.className.slice(0, 60) : targetEl?.className,
        clientX: e.clientX,
        clientY: e.clientY,
        oldRef: rightClickCellRef.current,
      });
      // 位置始终记录（不受容器判定影响），保证「像素吸附」几何兜底始终有可用的右键点
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      rightClickPosRef.current = { x: e.clientX, y: e.clientY };
      // 每次右键先复位「字段标签名」标记；命中 label 格时再置 true（见下方命中格分支）
      (window as any).__univerRightClickLabelCell = false;
      if (!inside) return;

      // ── 诊断：右键时把坐标/尺寸/各定位结果全部打出，用于一次性定死映射关系 ──
      try {
        // 用缓存的活动表，避免命令执行回调里再调 getActiveSheet() 触发 redi 循环依赖
        const sheet: any = sheetRef.current;
        const canvasEl = containerRef.current?.querySelector('canvas');
        const canvasRect = canvasEl?.getBoundingClientRect();
        if (sheet && canvasRect) {
          const rx = e.clientX - canvasRect.left;
          const ry = e.clientY - canvasRect.top;
          const widths = [0, 1, 2, 3].map((c) => { try { return sheet.getColumnWidth?.(c); } catch { return null; } });
          const heights = [0, 1, 2, 3, 4].map((r) => { try { return sheet.getRowHeight?.(r); } catch { return null; } });
          let hit: any = null;
          try { hit = sheet.hitTest?.(e.clientX, e.clientY); } catch { /* ignore */ }

          // 已知挂了元数据的字段格，逐个给出像素矩形，用来判断点击落在哪一格
          const fieldKeys = Object.keys(cellFieldMetaMap.current);
          const rects: Record<string, any> = {};
          const vals: Record<string, any> = {};
          for (const key of fieldKeys.slice(0, 6).concat(['1_1', '1_0'])) {
            const [r, c] = key.split('_').map(Number);
            if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
            try { rects[key] = sheet.getCellRect?.(r, c); } catch { /* ignore */ }
            try { vals[key] = sheet.getRange?.(r, c, 1, 1)?.getValue?.(); } catch { /* ignore */ }
          }

          const handCalc = getCellFromMouseEvent(e.clientX, e.clientY);
          const round = (n: any) => (typeof n === 'number' ? Math.round(n * 10) / 10 : n);
          console.log('[CtxMenuDiag]', JSON.stringify({
            client: { x: e.clientX, y: e.clientY },
            canvas: { left: round(canvasRect.left), top: round(canvasRect.top) },
            rel: { x: round(rx), y: round(ry) },
            widths: widths.map(round),
            heights: heights.map(round),
            handCalc,
            hitTest: hit ? { row: hit.row, col: hit.column } : null,
            rects,
            vals,
            fieldKeys,
          }));
        }
      } catch (diagErr) {
        console.warn('[CtxMenuDiag] 诊断失败:', diagErr);
      }

      // 命中格：hitTest 成功即采用（与 Univer 自身判定同源，最可靠）；
      // hitTest 拿不到时，仅在点击确实落在容器内才用 getCellFromMouseEvent 的累加兜底，
      // 避免页面其它区域的右键把缓存污染成无意义的格子。
      // 另：不能用 window.__univerFAPI，它可能是 HMR 残留的另一个 Univer 实例。
      let cell: { row: number; col: number } | null = null;
      try {
        const sheetHit: any = sheetRef.current;
        const hit = sheetHit && typeof sheetHit.hitTest === 'function' ? sheetHit.hitTest(e.clientX, e.clientY) : null;
        if (hit && Number.isFinite(hit.row) && Number.isFinite(hit.column) && hit.row >= 0 && hit.column >= 0) {
          cell = { row: hit.row, col: hit.column };
        }
      } catch { /* ignore */ }
      if (!cell) {
        try { cell = getCellFromMouseEvent(e.clientX, e.clientY) as any; } catch { /* ignore */ }
      }
      // 命中格：记录是否是「字段标签名」单元格（cellType==='label'）。
      // 供 Univer 原生右键菜单隐藏 只读/可编辑/必填 等字段属性项（标签格不承载这些属性）。
      let isRightClickLabelCell = false;
      if (cell && cell.row >= 0 && cell.col >= 0) {
        rightClickCellRef.current = { row: cell.row, col: cell.col };
        console.log('[CtxMenu] 右键命中格:', { x: e.clientX, y: e.clientY, row: cell.row, col: cell.col });
        const rk = `${cell.row}_${cell.col}`;
        const rm = cellFieldMetaMap.current[rk];
        if (rm && rm.cellType === 'label') {
          isRightClickLabelCell = true;
        } else {
          // 兜底：内存 Map 未同步时，从持久化布局读取该格元数据
          const _sd = layoutDataRef.current ? resolveSheetData(layoutDataRef.current) : null;
          const _cd = _sd?.cellData;
          const _co = (_cd && (_cd[cell.row]?.[cell.col] || _cd[String(cell.row)]?.[String(cell.col)])) || undefined;
          if (_co?.fieldMeta?.cellType === 'label') isRightClickLabelCell = true;
        }
      }
      (window as any).__univerRightClickLabelCell = isRightClickLabelCell;
    };
    window.addEventListener('mousemove', handleMouseMove, true);
    window.addEventListener('contextmenu', handleContextMenuCapture, true);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove, true);
      window.removeEventListener('contextmenu', handleContextMenuCapture, true);
    };
  }, [getCellFromMouseEvent]);

  // ─────────────────────────────────────────────────────────────────
  // 监听 univer 右键菜单字段属性变更事件（来自 univer 核心的 field-attr.command.ts）
  // ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    // 解析某坐标「附近」的字段元数据：先本格，再上下左右相邻格。
    //
    // 必须带相邻回退的原因：设计上一个字段占两格（前一格=标签，后一格=字段占位符），
    // 而元数据挂在标签格上（实测 fieldKeys=['1_0']，但字段值 🔒📝${field_1} 在 (1,1)）。
    // setFieldAttr 内部正是用 resolveCellFieldId（含相邻回退）按 fieldId 定位、
    // 并让 label 与 field 同步生效；因此这里的门限判断必须同样带相邻回退，
    // 否则右键字段格会被误判为「没有元数据」，setFieldAttr 永远得不到调用。
    const findMetaNear = (r: number, c: number): { key: string; meta: any } | null => {
      // 窗口：本格 + 相邻(±1) + 扩展(±3列/±1行)，按到点击点距离优先。
      // 右击常落在字段右缘外侧（实测偏移 2 列：字段在 (1,1)、命中 (1,3)），
      // 仅查相邻 4 格够不到，必须扩大窗口；并在 Map 为空时回退到持久化 layoutData。
      const R = 1, C = 3;
      const cand: Array<[number, number]> = [];
      for (let dr = -R; dr <= R; dr++) {
        for (let dc = -C; dc <= C; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && cc >= 0) cand.push([rr, cc]);
        }
      }
      cand.sort(
        (a, b) =>
          Math.abs(a[0] - r) + Math.abs(a[1] - c) - (Math.abs(b[0] - r) + Math.abs(b[1] - c)),
      );

      // 1) 内存 Map（当前会话最实时）
      for (const [rr, cc] of cand) {
        const m = cellFieldMetaMap.current[`${rr}_${cc}`];
        if (m) return { key: `${rr}_${cc}`, meta: m };
      }
      // 2) 持久化布局兜底（刷新后 Map 可能为空，但 layoutData 已加载、含 fieldMeta）
      const data = layoutDataRef.current;
      const sd = data ? resolveSheetData(data) : null;
      const cd = sd?.cellData;
      if (cd) {
        for (const [rr, cc] of cand) {
          const cell = cd[rr]?.[cc] || cd[String(rr)]?.[String(cc)];
          const fm = (cell as any)?.fieldMeta;
          // 跳过已显式移除的字段，避免从旧 layoutData 复活（与 lookupCellMeta 一致）
          if (fm && !isTombstoned(fm)) {
            cellFieldMetaMap.current[`${rr}_${cc}`] = fm; // 同步回 Map
            return { key: `${rr}_${cc}`, meta: fm };
          }
        }
      }

      // 3) 单元格实际内容兜底：字段仍画在表上（含 ${fieldName} 占位符）即反解重建，
      //    确保即使 Map 与 layoutData 都为空，属性切换也能命中并生效（与 lookupCellMeta 一致）。
      const sheet3 = sheetRef.current;
      if (sheet3) {
        let targetName: string | null = null;
        for (const [rr, cc] of cand) {
          try {
            const v = String(sheet3.getRange(rr, cc).getValue() ?? '');
            const mm = v.match(/\$\{([^}]+)\}/);
            if (mm) { targetName = mm[1]; break; }
          } catch { /* ignore */ }
        }
        if (targetName) {
          const rebuilt = rebuildFieldMetaFromSheet(targetName, sheet3, r, c);
          // 尊重墓碑：已移除字段不反解重建
          if (rebuilt && !isTombstoned(rebuilt.meta)) return rebuilt;
        }
      }
      return null;
    };

    const handleFieldAttrChange = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail || detail.attr === undefined) return;
      // 命令执行期间调用 facade（getSelection/getRange）会触发 redi 循环依赖，整体延迟到命令结束后执行
      setTimeout(() => {
      // 获取当前选中单元格
      const workbook = workbookRef.current;
      if (!workbook) return;

      try {
        // 反算目标格子坐标：收集全部候选，取第一个「确实挂了字段元数据」的坐标。
        // 旧实现只要第一个候选非负就直接使用，即使该格根本没有元数据也不再回退，
        // 一旦坐标偏离（如右击不移动选区、取到旧格）就永远查不到字段，
        // 表现为「只读切不回可编辑 / 必填」。
        // 用缓存的活动表，避免命令执行回调里再调 getActiveSheet() 触发 redi 循环依赖
        const sheet = sheetRef.current;
        const candidates: { row: number; col: number; src: string }[] = [];

        // 1) 右键命中缓存（右键那一刻锁定，最可靠）
        const rc = rightClickCellRef.current;
        if (rc && rc.row >= 0 && rc.col >= 0) {
          candidates.push({ row: rc.row, col: rc.col, src: 'rightClickCellRef' });
        }
        // 2) 当前活动选区（次选：右击不移动选区，可能是旧格）
        // 注：不再用「实时鼠标位置」反算——点击菜单项时鼠标已移到菜单上，
        // 反算出来的格子是菜单遮挡处的格子，会误伤其它字段。
        // 命令执行回调里 sheet.getSelection() 会触发 redi 循环依赖(FSelection)，包裹后跳过、回退到已锁定的 rightClickCellRef
        let currentCell: any = null;
        try { currentCell = sheet?.getSelection?.()?.getCurrentCell?.(); } catch { /* 命令执行中 getSelection 成环，跳过 */ }
        if (currentCell) {
          candidates.push({ row: currentCell.actualRow, col: currentCell.actualColumn, src: 'selection' });
        }

        let row = candidates[0]?.row ?? -1;
        let col = candidates[0]?.col ?? -1;
        let src = candidates[0]?.src ?? 'none';
        let fieldMeta: FieldMeta | null = null;
        for (const c of candidates) {
          const found = findMetaNear(c.row, c.col);
          if (found) {
            // 作用坐标仍用「右键命中的那一格」：setFieldAttr 内部会按 fieldId
            // 找出标签格与字段格，让二者同步生效（resolveCellFieldId 亦含相邻回退）。
            row = c.row;
            col = c.col;
            src = found.key === `${c.row}_${c.col}` ? c.src : `${c.src}+near(${found.key})`;
            fieldMeta = found.meta as FieldMeta;

            // 元数据补齐：若本格其实是「字段占位符」（形如 🔒 📝 ${field_1}）却没有元数据，
            // 而相邻格（标签格）挂了同一字段，则把元数据克隆到本格并标记为 field。
            // 否则 setFieldAttr 只会更新有元数据的格子，本格的图标/样式不会变，
            // 表现为「切了只读/可编辑/必填但没效果」。
            if (found.key !== `${c.row}_${c.col}`) {
              try {
                const cellVal = String(sheet?.getRange?.(c.row, c.col, 1, 1)?.getValue?.() ?? '');
                if (cellVal.includes('${')) {
                  cellFieldMetaMap.current[`${c.row}_${c.col}`] = {
                    ...(found.meta as any),
                    cellType: 'field',
                  };
                  console.log('[FieldAttrEvent] 已补齐字段格元数据:', `${c.row}_${c.col}`, '来源相邻格', found.key);
                }
              } catch { /* ignore */ }
            }
            break;
          }
        }

        // 3) 兜底：按像素矩形吸附到字段格
        //    索引约定若与写入时不一致（历史数据/约定漂移），按索引就永远查不到元数据，
        //    此时改用几何位置判定：右键那一刻的点落在哪个字段格的矩形内。
        if (!fieldMeta) {
          const snapped = findFieldCellByPosition();
          if (snapped) {
            const m = cellFieldMetaMap.current[`${snapped.row}_${snapped.col}`];
            if (m) {
              row = snapped.row;
              col = snapped.col;
              src = 'rectSnap';
              fieldMeta = m as FieldMeta;
            }
          }
        }

        const cellKey = `${row}_${col}`;
        console.log('[FieldAttrEvent] 查找前 Map keys =', Object.keys(cellFieldMetaMap.current), '目标', cellKey, '来源', src, '候选', candidates);

        if (fieldMeta) {
          // 通过 window 桥接调用 setFieldAttr（如果有暴露）
          const gridApi = (window as any).univerExcelGrid;
          if (gridApi && gridApi.setFieldAttr) {
            gridApi.setFieldAttr(row, col, detail.attr);
            console.log(`[FieldAttrEvent] 通过 univer 菜单设置字段属性: row=${row}, col=${col}, attr=${detail.attr}`);
          }
        } else {
          // 诊断：持久化布局里到底有没有 fieldMeta（区分"坐标偏差"还是"元数据根本没落库"）
          let layoutFieldCount = 0;
          try {
            const sd = layoutDataRef.current ? resolveSheetData(layoutDataRef.current) : null;
            const cd = sd?.cellData;
            if (cd) {
              Object.entries(cd).forEach(([, rd]: any) => {
                Object.entries(rd || {}).forEach(([, cell]: any) => {
                  if ((cell as any)?.fieldMeta) layoutFieldCount++;
                });
              });
            }
          } catch { /* ignore */ }
          console.warn('[FieldAttrEvent] 选中单元格没有字段元数据:', { row, col, layoutFieldCount });
        }
      } catch (e) {
        console.warn('[FieldAttrEvent] 处理字段属性变更失败:', e);
      }
      }, 0);
    };

    window.addEventListener('univer-field-attr-change', handleFieldAttrChange);

    // 清空单元格事件
    const handleCellClear = () => {
      const workbook = workbookRef.current;
      if (!workbook) return;
      // 命令执行期间调用 facade（getRange/getSelection）会触发 redi 循环依赖，整体延迟到命令结束后执行
      setTimeout(() => {
      try {
        // 用缓存的活动表，避免命令执行回调里再调 getActiveSheet() 触发 redi 循环依赖
        const sheet = sheetRef.current;
        // 与字段属性一致：优先用右键那一刻锁定的命中格 rightClickCellRef，其次活动选区。
        // 不用「实时鼠标位置」反算：点击菜单项时鼠标已移到菜单上，会反算出菜单遮挡处的格子。
        let row = -1;
        let col = -1;
        const rc = rightClickCellRef.current;
        if (rc && rc.row >= 0 && rc.col >= 0) {
          row = rc.row;
          col = rc.col;
        }
        if (row < 0 || col < 0) {
          const selection = sheet?.getSelection?.();
          if (!selection) return;
          const currentCell = selection.getCurrentCell();
          if (!currentCell) return;
          row = currentCell.actualRow;
          col = currentCell.actualColumn;
        }
        // 把「命中格」吸附到真实字段格（右键常偏移，文档实测可达 2 列），
        // 并必须采用 findMetaNear 修正后的坐标，否则会清空格值却碰不到真正的字段 meta，
        // 导致字段元数据残留、面板不刷新。
        //
        // ⚠️ 但吸附必须是【精确命中优先、绝不跨格】：
        //   findMetaNear 的窗口是 ±1 行 / ±3 列，会把右键的**普通格**吸附到**相邻字段格**，
        //   导致「清空单元格」清错了对象（用户右键的格没动，反而删了旁边的字段）。
        //   故这里只用「本格自身」的元数据判定；本格没有字段元数据 → 就清本格。
        const exactMeta = lookupExactCellMeta(row, col);
        let targetRow = row;
        let targetCol = col;
        if (exactMeta) {
          // 本格就是字段格 / 标签格 → 用它（只清本格，标签格清空不影响字段格，反之亦然）
          targetRow = row;
          targetCol = col;
        } else if (row < 0 || col < 0) {
          // ★ 仅当「没有锁定命中格」时才用像素矩形兜底（精确命中，不跨格）。
          //   已锁定命中格时不再跨格吸附 —— 否则右键普通格会误清相邻字段格。
          const snapped = findFieldCellByPosition();
          if (snapped) {
            targetRow = snapped.row;
            targetCol = snapped.col;
          }
        }

        const gridApi = (window as any).univerExcelGrid;
        if (gridApi && gridApi.clearCell) {
          // ★ 不再「标签格 → 反查同字段的字段格」：清空单元格只应影响被右键的那一格。
          //   反查会把标签格的清空转嫁到字段格（标签还在、字段没了），与预期相反。
          gridApi.clearCell(targetRow, targetCol);
          console.log(`[CellClearEvent] 通过 univer 菜单清空单元格: row=${targetRow}, col=${targetCol} (命中 ${row}_${col})`);
        }
      } catch (e) {
        console.warn('[CellClearEvent] 清空单元格失败:', e);
      }
      }, 0);
    };
    window.addEventListener('univer-cell-clear', handleCellClear);

    return () => {
      window.removeEventListener('univer-field-attr-change', handleFieldAttrChange);
      window.removeEventListener('univer-cell-clear', handleCellClear);
    };
  }, [getCellFromMouseEvent, findFieldCellByPosition]);

  // ─────────────────────────────────────────────────────────────────
  // ★★★ 全局 window 级别原生 drop 监听器（终极兜底方案）★★★
  // 独立于任何组件状态，确保在整个页面生命周期内都能捕获 drop 事件。
  // 即使 workbook 未就绪也会注册，只是不处理而已。
  // ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    console.log('[GlobalDrop] 注册全局 window drop 监听器');

    let dragCount = 0;

    const handleGlobalDragOver = (e: DragEvent) => {
      // 检查是否有待放置的字段；只阻止默认行为以允许 drop，不绘制任何落点边框
      const pending = (window as any).__pendingField;
      if (pending) {
        e.preventDefault();
        e.dataTransfer!.dropEffect = 'copy';
      }
    };

    const handleGlobalDrop = (e: DragEvent) => {
      dragCount++;
      console.log(`[GlobalDrop][${dragCount}] drop 事件触发`, {
        hasDataTransfer: !!e.dataTransfer,
        types: e.dataTransfer ? Array.from(e.dataTransfer.types) : [],
        clientX: e.clientX,
        clientY: e.clientY,
        target: e.target?.tagName || 'unknown',
      });

      // 如果没有待放置字段，直接返回
      const pendingField = (window as any).__pendingField;
      if (!pendingField) {
        console.log('[GlobalDrop] 无待放置字段，跳过');
        return;
      }

      console.log('[GlobalDrop] 检测到待放置字段:', pendingField.fieldLabel || pendingField.fieldName);

      // 只有当 workbook 就绪时才处理
      if (!workbook) {
        console.log('[GlobalDrop] workbook 未就绪，跳过处理');
        return;
      }

      // 获取字段数据
      let fieldData: any = pendingField;

      // 计算单元格坐标
      const { row, col } = getCellFromMouseEvent(e.clientX, e.clientY);
      console.log(`[GlobalDrop] 计算单元格: (${row}, ${col})`);

      // 执行放置
      if (row >= 0 && col >= 0) {
        console.log('[GlobalDrop] 执行 handleFieldDrop');
        handleFieldDrop(fieldData, row, col);
        e.preventDefault();
      }
    };

    window.addEventListener('dragover', handleGlobalDragOver, false);
    window.addEventListener('drop', handleGlobalDrop, false);
    console.log('[GlobalDrop] ✅ 全局监听器已注册');

    return () => {
      window.removeEventListener('dragover', handleGlobalDragOver, false);
      window.removeEventListener('drop', handleGlobalDrop, false);
      console.log('[GlobalDrop] 监听器已移除');
    };
  }, [workbook, handleFieldDrop, getCellFromMouseEvent]);

  // ─────────────────────────────────────────────────────────────────
  // ★★★ 容器级别原生 drop 监听器（兜底方案）★★★
  // 绕过 react-dnd 和 Univer Event.Drop 两条路径。
  // 注册到 container 元素上，确保能捕获到 drop 事件。
  // 注意：必须同时监听 dragover 并阻止默认行为，否则 drop 事件不会触发。
  // ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    // ★★★ 调试：确认 useEffect 被执行 ★★★
    console.log('[NativeDrop] useEffect 执行, workbook:', !!workbook);

    if (!workbook || !containerRef.current) {
      console.log('[NativeDrop] workbook 或 container 未就绪，跳过注册');
      return;
    }

    const container = containerRef.current;
    let dragCount = 0;

    // 必须阻止 dragover 的默认行为，否则 drop 事件不会触发
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleNativeDrop = (e: DragEvent) => {
      // ★★★ 调试：记录所有 drop 事件 ★★★
      console.log('[NativeDrop] drop 事件触发', {
        hasDataTransfer: !!e.dataTransfer,
        types: e.dataTransfer ? Array.from(e.dataTransfer.types) : [],
        clientX: e.clientX,
        clientY: e.clientY,
        target: e.target?.tagName || 'unknown',
      });

      if (!e.dataTransfer) return; // 不是拖拽事件，忽略

      dragCount++;
      const eventId = dragCount;

      // Step 1: 获取字段数据
      const pendingField = (window as any).__pendingField;
      let fieldData: any = null;

      if (pendingField) {
        fieldData = pendingField;
      }

      if (!fieldData && e.dataTransfer) {
        try {
          const jsonStr = e.dataTransfer.getData('application/json');
          if (jsonStr) {
            fieldData = JSON.parse(jsonStr);
          }
        } catch { /* ignore */ }
      }

      if (!fieldData) return;

      // Step 2: 获取鼠标坐标 → 转换为单元格坐标
      const { row, col } = getCellFromMouseEvent(e.clientX, e.clientY);
      console.log(`[NativeDrop][${eventId}] drop at (${e.clientX},${e.clientY}) → cell(${row},${col}), field=${fieldData.fieldLabel || fieldData.fieldName}`);

      // Step 3: 执行字段放置
      if (row >= 0 && col >= 0) {
        handleFieldDrop(fieldData, row, col);
        e.preventDefault();
        e.stopPropagation();
      }
    };

    container.addEventListener('dragover', handleDragOver);
    container.addEventListener('drop', handleNativeDrop);
    console.log('[NativeDrop] container drop 监听器已注册');

    return () => {
      container.removeEventListener('dragover', handleDragOver);
      container.removeEventListener('drop', handleNativeDrop);
    };
  }, [workbook, handleFieldDrop, getCellFromMouseEvent, containerRef.current]);

  // ─────────────────────────────────────────────────────────────────
  // ★★★ 单元格双击 → 打开「标签页」独立子画布（按CellDoubleClick）★★★
  // Univer 未暴露单元格双击事件，且画布是 canvas 渲染；双击时该格已被选中，
  // 故在 container 上挂原生 dblclick，取当前选中格坐标回调 onCellDoubleClick。
  // 父组件 handleCellDoubleClick 内部仅对标签页格生效，其余格 no-op，全局回调安全。
  // ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handler = (e: MouseEvent) => {
      // 只处理 Univer 容器内的双击，避免页面其它区域污染
      if (!(e.target instanceof Node) || !containerRef.current || !containerRef.current.contains(e.target)) return;
      const sheet: any = sheetRef.current;
      if (!sheet) return;
      let selection: any = null;
      try { selection = sheet.getSelection(); } catch { return; }
      if (!selection) return;
      const currentCell = selection.getCurrentCell ? selection.getCurrentCell() : null;
      if (!currentCell) return;
      const row = currentCell.actualRow;
      const col = currentCell.actualColumn;
      if (row == null || col == null) return;
      // 带上本实例 API：父组件必须读发出双击的画布元数据，不能拿可能过期的 mainGridApiRef
      onCellDoubleClickRef.current?.(row, col, activeInstRef.current?.gridApi);
    };

    container.addEventListener('dblclick', handler);
    return () => container.removeEventListener('dblclick', handler);
  }, [containerRef.current]);

  // ─────────────────────────────────────────────────────────────────
  // ★★★ 核心：拖拽时禁用 Univer canvas 的 pointer-events ★★★
  //
  // 问题根因：Univer 内部渲染的 <canvas> 元素覆盖在 container 之上，
  //          canvas 会拦截所有鼠标/拖放事件（dragenter/dragover/drop），
  //          导致 react-dnd 的 useDrop 和原生 drop 监听器都无法收到事件。
  //
  // 解决方案：监听容器上的 dragenter/dragleave/drop/dragend 事件，
  //           在拖拽进行中将 container 内所有 canvas 的 pointer-events 设为 none，
  //           让事件穿透到下层的 drop target。拖拽结束后恢复。
  // ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    /** 将 container 内所有 canvas 的 pointer-events 设为 none */
    const disableCanvasPointerEvents = () => {
      const canvases = container.querySelectorAll('canvas');
      canvases.forEach((c) => {
        (c as HTMLElement).style.pointerEvents = 'none';
      });
    };

    /** 恢复 container 内所有 canvas 的 pointer-events */
    const restoreCanvasPointerEvents = () => {
      const canvases = container.querySelectorAll('canvas');
      canvases.forEach((c) => {
        (c as HTMLElement).style.pointerEvents = '';
      });
    };

    let isDragOver = false;

    const handleDragEnter = (e: DragEvent) => {
      // 只响应外部拖入（从 FieldPalette 拖来的字段）
      const pending = (window as any).__pendingField;
      if (!pending) return;

      e.preventDefault();
      e.stopPropagation();
      if (!isDragOver) {
        isDragOver = true;
        disableCanvasPointerEvents();
        console.log('[CanvasBypass] 拖拽进入 Univer 区域，已禁用 canvas pointer-events');
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      // 只有真正离开 container 时才恢复（避免子元素触发的 dragleave 误判）
      const relatedTarget = e.relatedTarget as Node | null;
      if (container.contains(relatedTarget)) return;

      if (isDragOver) {
        isDragOver = false;
        restoreCanvasPointerEvents();
        console.log('[CanvasBypass] 拖拽离开 Univer 区域，已恢复 canvas pointer-events');
      }
    };

    const handleDragEnd = () => {
      if (isDragOver) {
        isDragOver = false;
        restoreCanvasPointerEvents();
        console.log('[CanvasBypass] 拖拽结束，已恢复 canvas pointer-events');
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (isDragOver) {
        isDragOver = false;
        // 延迟一帧恢复，确保 drop 事件处理完成
        requestAnimationFrame(() => restoreCanvasPointerEvents());
        console.log('[CanvasBypass] drop 完成，已恢复 canvas pointer-events');
      }
    };

    container.addEventListener('dragenter', handleDragEnter);
    container.addEventListener('dragleave', handleDragLeave);
    container.addEventListener('dragend', handleDragEnd);
    container.addEventListener('drop', handleDrop);

    // 全局 dragend 兜底：防止拖拽在 container 外结束导致未恢复
    window.addEventListener('dragend', handleDragEnd);

    console.log('[CanvasBypass] canvas pointer-events 穿透逻辑已注册');

    return () => {
      container.removeEventListener('dragenter', handleDragEnter);
      container.removeEventListener('dragleave', handleDragLeave);
      container.removeEventListener('dragend', handleDragEnd);
      container.removeEventListener('drop', handleDrop);
      window.removeEventListener('dragend', handleDragEnd);
      restoreCanvasPointerEvents();
    };
  }, [containerRef.current]);

  // ──────────────────────────────────────
  // 渲染
  // 注意：containerRef 的 div 必须始终渲染，否则 ref 回调永远不会触发，
  // 导致递归 RAF 永远等不到 containerRef.current，一直卡在"加载中"。
  // 加载/错误状态用遮罩层叠加显示，不替换 container div。
  // ──────────────────────────────────────
  return (
    <Card
      title={
        <span style={{ fontSize: 13 }}>
          📋 工作表: {sheetName}
          {pendingField && (
            <span style={{ marginLeft: 12, color: '#1890ff', fontSize: 12 }}>
              待放置: {pendingField.fieldLabel || pendingField.label || pendingField.fieldName || pendingField.type}
            </span>
          )}
        </span>
      }
      size="small"
      styles={{ body: { padding: 0, position: 'relative' } }}
      extra={[
        <Button key="save" size="small" type="primary" onClick={saveLayoutData}>
          保存
        </Button>,
      ]}
    >
      {/* 始终渲染 container，确保 ref 回调能触发 */}
      <div
        ref={(el) => {
          containerRef.current = el;
          if (el) {
            (dropRef as any)(el);
          }
        }}
        style={{
          width: '100%',
          height: 600,
          border: '1px solid #d9d9d9',
          backgroundColor: isOver ? '#e6f7ff' : '#fff',
          transition: 'background-color 0.2s',
          position: 'relative',
          overflow: 'hidden',
        }}
      ></div>

      {/* 加载中遮罩 */}
      {!initialized && !initError && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(255,255,255,0.8)',
            zIndex: 10,
          }}
        >
          <Spin size="large" description="正在加载 Excel 表格..." />
        </div>
      )}
      {/* 错误遮罩 */}
      {initError && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(255,255,255,0.9)',
            zIndex: 10,
            color: '#ff4d4f',
          }}
        >
          <p>Excel 初始化失败</p>
          <p style={{ fontSize: 12, color: '#999' }}>{initError}</p>
          <Button type="primary" onClick={() => { setInitError(''); window.location.reload(); }}>
            重新加载
          </Button>
        </div>
      )}
    </Card>
  );
};

export default UniverExcelGrid;
