import React, { useMemo, useState, useCallback, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import { useProcessRuntimeSettings } from '@/pages/FormMode/WorkflowDesign/settings/useProcessRuntimeSettings';
import { dataApi } from '@/services/formmode';
import dayjs from 'dayjs';
import { Modal, Button, Space, Typography, Form, Input, Select, DatePicker, Checkbox, Radio, InputNumber, Tag, message, Table, Segmented, Upload, Alert } from 'antd';
import {
  PrinterOutlined,
  DownloadOutlined,
  ReloadOutlined,
  CloseOutlined,
  FileTextOutlined,
  PaperClipOutlined,
  SendOutlined,
  PlusOutlined,
  DeleteOutlined,
  CopyOutlined,
  InfoCircleOutlined,
  UploadOutlined,
} from '@ant-design/icons';
// 布局级代码块（可执行脚本）：按表单加载时 loadScript() 注入执行脚本的行为
import { LAYOUT_SCRIPT_HOST_ID, getLayoutScript, runLayoutScript } from '../utils/runLayoutScript';
// 字段 / 表头 DOM id 方案：让代码块中的 JS 能按 id 直接访问与操作字段
import {
  buildDomIdMap,
  buildFieldDomIds,
  domDataProps,
  installFieldDomApi,
  type FieldDomIds,
} from '../utils/fieldDomId';
// ★ 字段控件唯一渲染入口（共享层）：本页不再自行 switch 字段类型
import FieldControl from '@/components/FormMode/FieldControl';
// 字段类型编码 → 中文标签（单一来源，见 components/FormMode/fieldTypes.ts）
import {
  getBrowserTypeLabel,
  getFieldTypeLabel,
  type ControlType,
} from '@/components/FormMode/fieldTypes';
// 字段控件外观变体（desktop / mobile / auto）与统一令牌（颜色/字号/尺寸单一来源）
import type { FieldVariant } from '@/components/FormMode/fieldTokens';
import { EXCEL_PREVIEW_TOKENS, FIELD_COLOR, MOBILE_FIELD_TOKENS } from '@/components/FormMode/fieldTokens';
// 运行期公式求值 + 标签页配置解析（单一来源 elementSchema）
import {
  resolveSheetFormulas,
  evaluateFormula,
  evaluateFormulaCell,
  getFormulaConfig,
  getFormulaConfigs,
  getFormulaDestFields,
  getFormulaDestRefs,
  getFormulaTriggerRefs,
  buildLayoutFieldValueResolver,
  parseFormulaFieldRef,
  normalizeFormulaFieldScope,
  type CellGetter,
  type FieldGetter,
  type FormulaConfig,
  type FormulaFieldValueResolver,
} from '../utils/formulaUtils';
// 自定义函数（workflow_formula）运行时：顶层加载一次，深层组件经 Context 取用
import {
  CustomFunctionContext,
  useCustomFunctionContext,
  useCustomFunctionResolver,
} from '../utils/customFunctionRuntime';
// 金额大写（既有规范 numberChangeToChinese）
import { numberToChineseCapital } from '../utils/amountChinese';
import {
  findTabCellPos,
  parseTabGroup,
  tabStyleCss,
  tabStyleToCss,
  type TabConfig,
  type TabGroupConfig,
} from '../elementSchema';
// 插入元素运行期渲染（多语言/说明/标签页/图片/链接/Iframe/条码/门户/文本）
import {
  BarcodeImage,
  IframeArea,
  ImageElement,
  LinkElement,
  MultiLangLabel,
  NoteTip,
  PortalElement,
  TabElement,
  TextElement,
  ElementContext,
} from './ElementNodes';

const { Text } = Typography;
const { TextArea } = Input;

/**
 * 展示型字段类型：这些类型没有可编辑的表单值，渲染时沿用单元格原始文本
 * （已剔除 "📝 ${xm}" 之类模板占位符）。
 */
const DISPLAY_ONLY_TYPES = ['richtext', 'group', 'custom', 'label'];

// ──────────────────────────────────────────────
// 类型定义 - 与 UniverExcelGrid 保持一致
// ──────────────────────────────────────────────

interface FieldMeta {
  fieldId?: string | number;
  fieldName: string;
  fieldLabel: string;
  fieldType: string;
  /** 单元格类型：label=静态标签文本（仅展示，不可输入），field=数据绑定字段（可输入），
   *  detailTableMarker=主表「明细表标记」格（对应 detailTable 序号），
   *  element=「插入」类非字段元素（运行期由 ElementNodes 单独渲染，不参与字段值收集/必填校验） */
  cellType?: 'label' | 'field' | 'detailTableMarker' | 'element';
  /** element 格：元素类型与配置（≈ 既有规范 etype / jsonparam），见 elementSchema.ts */
  elementType?: string;
  elementConfig?: Record<string, any>;
  /** 明细表标记格对应的明细表序号 */
  detailTable?: number;
  /** 后端字段类型（fieldHtmlType）：1文本 2多行文本 3浏览按钮 4选择框 5附件 6复选框 7特殊字段 8布局组件 */
  fieldHtmlType?: number;
  /** 后端字段细类（fieldType 数值）；fieldHtmlType=3 时即浏览按钮类型（1人力资源 / 161多人力资源 …） */
  fieldTypeNum?: number;
  /** 浏览按钮类型（browType，优先级高于 fieldTypeNum） */
  browserType?: number;
  required: boolean;
  readonly: boolean;
  /** 字段属性：0=不显示 1=只读 2=可编辑 3=必填（参照 既有规范 viewAttr） */
  fieldAttr?: number;
  /** 禁止手工编辑（onlyShow）：显示但不可手动修改；仅 可编辑(2)/必填(3) 有效 */
  onlyShow?: boolean;
  defaultValue?: string;
  placeholder?: string;
  length?: number;
  tooltip?: string;
  options?: { label: string; value: string }[];
  validationRule?: any;
}

interface CellDataItem {
  v: string | number | boolean | null;
  /** 公式表达式（Univer 的 f；按外部系统同类实现 的 formula 标记） */
  f?: string;
  /** 公式格配置（目标字段 / 触发时机 / 金额大写） */
  formulaCfg?: FormulaConfig;
  /** 公式格配置列表（一格多公式，index 0 = 主公式） */
  formulaCfgs?: FormulaConfig[];
  m?: string;
  t?: number;
  s?: any;
  /** 样式来源：user 为用户显式配置，旧布局无此字段 */
  styleSource?: Partial<Record<'bg' | 'color' | 'border' | 'font' | 'align' | 'size', 'user' | 'design'>>;
  fieldMeta?: FieldMeta;
  tag?: string;
}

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
  /** 整表背景图（sheet 级，按ss.backgroundImage） */
  backgroundImage?: string;
}

interface WorkbookLayoutData {
  id: string;
  name?: string;
  sheetOrder: string[];
  sheets: Record<string, SheetLayoutData>;
  version: string;
  /** 整表背景图（按datajson 顶层 backgroundImage） */
  backgroundImage?: string;
}

// 单元格值 key：sheetId + 行列，保证唯一
const cellKey = (sheetId: string, row: number, col: number) => `${sheetId}__${row}__${col}`;

/**
 * 按字段名定位字段格坐标 key（`${sheetId}__${row}__${col}`）。
 * 用于公式「结果写入字段」（既有规范 destfield）：把公式结果落到目标字段所在的表单值 key 上。
 */
const findFieldCellKey = (sheet: SheetLayoutData, fieldName: string): string | null => {
  if (!fieldName) return null;
  const cellData = sheet?.cellData || {};
  let labelFallback: string | null = null;
  for (const rk of Object.keys(cellData)) {
    const row = cellData[rk] || {};
    for (const ck of Object.keys(row)) {
      const meta = (row[ck] as CellDataItem)?.fieldMeta;
      if (!meta?.fieldName || String(meta.fieldName) !== fieldName) continue;
      // 标签格也带 fieldName，但不是公式结果的落点；必须优先找字段输入格
      if (meta.cellType === 'field') return cellKey(sheet.id || 'sheet1', Number(rk), Number(ck));
      if (!labelFallback) labelFallback = cellKey(sheet.id || 'sheet1', Number(rk), Number(ck));
    }
  }
  return labelFallback;
};

/** 从布局里取第一张表（明细表/页签布局与工作表布局统一入口） */
const firstSheetOfLayout = (layout: any): SheetLayoutData | null => {
  const sheets = layout?.sheets || {};
  const sid = String(layout?.sheetOrder?.[0] || Object.keys(sheets)[0] || 'sheet1');
  const sheet = sheets[sid] || (layout?.cellData ? layout : null);
  return sheet ? { ...sheet, id: String((sheet as any).id ?? sid) } : null;
};

const scopeTokenFromPrefix = (prefix?: string): string => {
  const s = scopeFromPrefix(prefix);
  const m = s.match(/^(dt\d+)/);
  return m ? m[1] : s;
};

/** 收集触发字段对应的表单值 key（作用域::字段名，兼容纯字段名） */
const collectTriggerValueKeys = (
  refs: string[],
  sheet: SheetLayoutData,
  keyPrefix: string,
  inlineDetailTables?: Record<number, any>,
  tabTables?: Record<string, any>,
  detailRowCounts?: Record<number, number>,
): string[] => {
  const out = new Set<string>();
  const currentScope = scopeTokenFromPrefix(keyPrefix);
  const scan = (sh: SheetLayoutData | null, prefix: string, name: string) => {
    if (!sh || !name) return;
    Object.entries(sh.cellData || {}).forEach(([rk, row]) => {
      Object.entries(row || {}).forEach(([ck, c]) => {
        const meta = (c as CellDataItem)?.fieldMeta;
        if (meta?.cellType === 'field' && String(meta.fieldName || '') === name) {
          out.add(`${prefix}${cellKey(sh.id || 'sheet1', Number(rk), Number(ck))}`);
        }
      });
    });
  };
  refs.forEach((raw) => {
    const { scope, name } = parseFormulaFieldRef(raw);
    if (!name) return;
    if (!scope) {
      // 历史配置无作用域：保留全表扫描
      scan(sheet, keyPrefix || '', name);
      Object.entries(inlineDetailTables || {}).forEach(([idx, sub]) => {
        const count = detailRowCounts?.[Number(idx)] ?? 1;
        for (let n = 0; n < count; n++) scan(firstSheetOfLayout(sub), `${keyPrefix || ''}dt${idx}__r${n}__`, name);
      });
      Object.entries(tabTables || {}).forEach(([tabId, sub]) => {
        scan(firstSheetOfLayout(sub), `${tabId}__`, name);
      });
    } else if (scope === currentScope || (scope === 'main' && currentScope === 'main')) {
      scan(sheet, keyPrefix || '', name);
    } else if (/^dt\d+$/.test(scope)) {
      const idx = Number(scope.slice(2));
      const sub = inlineDetailTables?.[idx];
      if (sub) {
        const count = detailRowCounts?.[idx] ?? 1;
        for (let n = 0; n < count; n++) scan(firstSheetOfLayout(sub), `${keyPrefix || ''}${scope}__r${n}__`, name);
      }
    } else if (tabTables?.[scope]) {
      scan(firstSheetOfLayout(tabTables[scope]), `${scope}__`, name);
    }
    out.add(String(raw));
  });
  return Array.from(out);
};

/** 跨主表/明细表/页签查找字段值 key，作用域引用优先，返回带命名空间的完整 key */
const findFormulaTargetKey = (
  ref: string,
  sheet: SheetLayoutData,
  keyPrefix: string,
  inlineDetailTables?: Record<number, any>,
  tabTables?: Record<string, any>,
  detailRowIndex?: number,
): string | null => {
  const { scope, name } = parseFormulaFieldRef(ref);
  if (!name) return null;
  const currentScope = scopeTokenFromPrefix(keyPrefix);
  const rowMatch = /^dt(\d+)__r(\d+)__/.exec(keyPrefix || '');
  const scopeRow = detailRowIndex ?? (rowMatch && scope === `dt${rowMatch[1]}` ? Number(rowMatch[2]) : 0);
  if (!scope || scope === currentScope || (scope === 'main' && currentScope === 'main')) {
    const own = findFieldCellKey(sheet, name);
    if (own) return `${keyPrefix || ''}${own}`;
  }
  if (!scope) {
    for (const [idx, sub] of Object.entries(inlineDetailTables || {})) {
      const sh = firstSheetOfLayout(sub);
      const key = sh ? findFieldCellKey(sh, name) : null;
      if (key) return `${keyPrefix || ''}dt${idx}__r${scopeRow}__${key}`;
    }
    for (const [tabId, sub] of Object.entries(tabTables || {})) {
      const sh = firstSheetOfLayout(sub);
      const key = sh ? findFieldCellKey(sh, name) : null;
      if (key) return `${tabId}__${key}`;
    }
    return null;
  }
  if (/^dt\d+$/.test(scope)) {
    const idx = Number(scope.slice(2));
    const sub = inlineDetailTables?.[idx];
    const sh = sub ? firstSheetOfLayout(sub) : null;
    const key = sh ? findFieldCellKey(sh, name) : null;
    return key ? `${scope}__r${scopeRow}__${key}` : null;
  }
  const sub = tabTables?.[scope];
  const sh = sub ? firstSheetOfLayout(sub) : null;
  const key = sh ? findFieldCellKey(sh, name) : null;
  return key ? `${scope}__${key}` : null;
};

/** 公式涉及哪些明细表作用域（目标字段 / 触发字段 / 表达式引用） */
const formulaDetailScopes = (cfg: FormulaConfig, expr: string): string[] => {
  const refs = [
    ...getFormulaDestRefs(cfg),
    ...getFormulaTriggerRefs(cfg),
    ...Array.from(expr.matchAll(/\$\{([^}]+)\}/g)).map((m) => m[1]),
  ];
  return Array.from(new Set(refs
    .map((r) => parseFormulaFieldRef(r).scope)
    .filter((s) => /^dt\d+$/.test(s))));
};

// ──────────────────────────────────────────────
// 设备识别：PC / 手机 双模式并存，默认按设备自动切换
// （既有规范 的 exceldesign 无独立移动端布局文件 → 移动端是在渲染层对同一份布局重排）
// ──────────────────────────────────────────────
const detectMobile = (): boolean => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mobileUA = /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Windows Phone/i.test(ua);
  return mobileUA || window.innerWidth <= 768;
};

// ──────────────────────────────────────────────
// 手机端「列表化」：把 Excel 网格重排为单列纵向流所需的条目
// ──────────────────────────────────────────────
type MobileItem =
  | { kind: 'field'; row: number; col: number; cell: CellDataItem; label: string; required: boolean; labelStyle?: any; labelCell?: CellDataItem }
  | { kind: 'title'; text: string; row: number; col: number; cellStyle?: any }
  | { kind: 'detail'; idx: number; row: number; col: number }
  | { kind: 'element'; row: number; col: number; cell: CellDataItem };

// 字段格实际使用的标签格（含坐标）：同行左侧 → 上 → 下 → 右。
// 返回坐标是为了把该标签格标记为「已消费」，避免它再被单独渲染成一行（分区标题重复的根因）。
// 只认真实存在的标签格；没有标签格时字段行不显示标签，不能拿字段元数据里的 fieldLabel 顶替。
// 同行左侧标签按视觉位置优先，即使 fieldId 与字段不一致也认领；其余方向仍要求 fieldId 一致。
// 历史布局的标签格可能只是普通文本（无 fieldMeta），这类只在正交相邻且文案与字段标签/字段名一致时才认领，
// 避免把「基本信息」等真正的分区标题误当成字段标签。
const normalizeLabelText = (text: string): string =>
  text.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();

const findLabelCell = (
  cellData: Record<string, Record<string, CellDataItem>>,
  r: number,
  c: number,
  meta?: FieldMeta,
  options?: { allowDiagonal?: boolean; consumed?: Set<string> },
): { row: number; col: number; label: string } | null => {
  const { allowDiagonal = false, consumed } = options || {};
  // 先找同行/正交标签；只有这些都没认领到时，才用斜向兜底带同 fieldId 的错位标签格。
  const dirs: [number, number][] = allowDiagonal
    ? [[-1, -1], [1, -1], [-1, 1], [1, 1]]
    : [[0, -1], [-1, 0], [1, 0], [0, 1]];
  for (const [dr, dc] of dirs) {
    const rr = r + dr;
    const cc = c + dc;
    if (consumed?.has(`${rr}_${cc}`)) continue;
    const cell = cellData?.[String(rr)]?.[String(cc)];
    const m = cell?.fieldMeta;
    if (m?.cellType === 'label') {
      if (allowDiagonal) {
        if (!meta?.fieldId || !m.fieldId || String(m.fieldId) !== String(meta.fieldId)) continue;
      } else {
        const isLeft = dr === 0 && dc === -1;
        if (!isLeft && meta?.fieldId && m.fieldId && String(m.fieldId) !== String(meta.fieldId)) continue;
      }
      return {
        row: rr,
        col: cc,
        label: m.fieldLabel || (cell?.v != null ? String(cell.v) : '') || meta?.fieldLabel || '',
      };
    }
    if (!m && !allowDiagonal) {
      const text = normalizeLabelText(cell?.v != null ? String(cell.v) : '');
      const expected = normalizeLabelText(meta?.fieldLabel || meta?.fieldName || '');
      if (text && expected && text === expected) {
        return { row: rr, col: cc, label: text };
      }
    }
  }
  return null;
};

// 按阅读顺序（行优先、列升序）抽取：
//   字段格 → 一行(标签 + 控件)；无字段的静态/合并文本 → 分区标题；明细表标记 → 明细表卡片
const extractMobileItems = (sheet: SheetLayoutData): MobileItem[] => {
  const cellData = sheet?.cellData || {};
  const mergedCells = sheet?.mergedCells || [];
  // 合并单元格中被覆盖的非锚点格：跳过，避免重复成行
  const covered = new Set<string>();
  mergedCells.forEach((m) => {
    for (let dr = 0; dr < (m.rowSpan || 1); dr++) {
      for (let dc = 0; dc < (m.colSpan || 1); dc++) {
        if (dr === 0 && dc === 0) continue;
        covered.add(`${m.row + dr}_${m.col + dc}`);
      }
    }
  });

  // 第一遍：先按同行/正交认领标签，再对未认领到的字段用同 fieldId 斜向兜底。
  // 两阶段很重要：同行左侧标签优先，避免斜向标签把本该属于下一行字段的标签提前抢走。
  const consumedLabels = new Set<string>();
  const fieldLabels = new Map<string, { label: string; labelStyle?: any }>();
  const eachField = (cb: (r: number, c: number, meta: FieldMeta) => void) => {
    Object.keys(cellData).forEach((rk) => {
      const r = parseInt(rk, 10);
      if (isNaN(r)) return;
      const rd = (cellData[rk] || {}) as Record<string, CellDataItem>;
      Object.keys(rd).forEach((ck) => {
        const c = parseInt(ck, 10);
        if (isNaN(c)) return;
        const meta = rd[ck]?.fieldMeta;
        if (meta?.cellType === 'field') cb(r, c, meta);
      });
    });
  };
  const claim = (r: number, c: number, meta: FieldMeta, allowDiagonal: boolean) => {
    const lc = findLabelCell(cellData, r, c, meta, { allowDiagonal, consumed: consumedLabels });
    if (!lc) return;
    consumedLabels.add(`${lc.row}_${lc.col}`);
    const labelCell = cellData[String(lc.row)]?.[String(lc.col)];
    fieldLabels.set(`${r}_${c}`, {
      label: lc.label,
      labelStyle: labelCell?.s,
      labelCell,
    });
  };
  eachField((r, c, meta) => claim(r, c, meta, false));
  eachField((r, c, meta) => {
    if (!fieldLabels.has(`${r}_${c}`)) claim(r, c, meta, true);
  });

  const items: MobileItem[] = [];
  Object.keys(cellData)
    .map(Number)
    .filter((n) => !isNaN(n))
    .sort((a, b) => a - b)
    .forEach((r) => {
      const rowData = (cellData[String(r)] || cellData[r] || {}) as Record<string, CellDataItem>;
      Object.keys(rowData)
        .map(Number)
        .filter((n) => !isNaN(n))
        .sort((a, b) => a - b)
        .forEach((c) => {
          if (covered.has(`${r}_${c}`)) return;
          const cell = (rowData[String(c)] ?? rowData[c]) as CellDataItem;
          if (!cell) return;
          const meta = cell.fieldMeta;
          if (meta?.cellType === 'detailTableMarker') {
            items.push({ kind: 'detail', idx: Number(meta.detailTable), row: r, col: c });
            return;
          }
          if (meta?.cellType === 'field') {
            const attr = meta.fieldAttr;
            const labelInfo = fieldLabels.get(`${r}_${c}`);
            items.push({
              kind: 'field',
              row: r,
              col: c,
              cell,
              label: labelInfo?.label || '',
              labelStyle: labelInfo?.labelStyle,
              labelCell: labelInfo?.labelCell,
              required: attr === 3 || !!meta.required,
            });
            return;
          }
          // 元素格（代码块 / 图片 / 链接 / Iframe / 二维码 …）：整行铺满渲染，不当作分区标题
          if (meta?.cellType === 'element') {
            items.push({ kind: 'element', row: r, col: c, cell });
            return;
          }
          if (meta?.cellType === 'label') {
            // 标签格只服务于字段行：已被认领的不重复渲染；未被认领的（错行/孤立标签）也不作为分区标题
            return;
          }
          // 有字段元数据但 cellType 未显式标注为 'field'（历史数据 / 落库遗漏，如部分日期字段）：
          // 与 PC 端 renderCellNode 兜底一致（非 marker/element/label 一律按字段渲染控件），
          // 否则这类字段格会被当成普通文本原样输出 "${xxx}" 占位符 → 手机端"没转化成功"。
          if (meta) {
            const labelInfo = fieldLabels.get(`${r}_${c}`);
            items.push({
              kind: 'field',
              row: r,
              col: c,
              cell,
              label: labelInfo?.label || '',
              labelStyle: labelInfo?.labelStyle,
              labelCell: labelInfo?.labelCell,
              required: meta.fieldAttr === 3 || !!meta.required,
            });
            return;
          }
          // 无字段元数据的普通文本：若已被相邻字段认领为标签（历史布局常见），不再单独成行
          if (consumedLabels.has(`${r}_${c}`)) return;
          // 其余普通文本 → 分区标题；纯占位符（${xxx}）是未转化的字段模板，不显示，避免预览残留 "${reqdate}"
          const v = cell.v;
          if (v !== undefined && v !== null) {
            const raw = String(v);
            const clean = raw.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
            if (clean && !/^\$\{[^}]+\}$/.test(clean)) {
              items.push({ kind: 'title', text: raw, row: r, col: c, cellStyle: cell.s });
            }
          }
        });
    });
  return items;
};

// 从布局数据（主表或明细表子画布）提取 sheet 列表（与 ExcelPreview 内部解析逻辑一致）
// 兼容两种形状：
//  - result/univer 形状：layout.sheets = { sheet1: {...} }（saveLayoutData() 返回值、预览写入的 layoutData）
//  - parentData 兼容形状：{ [sheetName]: result, sheetName, cellData, ... }（子画布 onLayoutChange 回调写回的
//    detailTables[idx] 即此形状，真正的 sheet 集合在 layout[sheetName].sheets 里）
const extractSheets = (layout: any): SheetLayoutData[] => {
  if (!layout) return [];
  if (layout.sheets) {
    const order = layout.sheetOrder || Object.keys(layout.sheets);
    return order.map((id: string) => layout.sheets[id]).filter(Boolean);
  }
  if (layout.sheetName && layout[layout.sheetName]?.sheets) {
    const inner = layout[layout.sheetName];
    const order = inner.sheetOrder || Object.keys(inner.sheets);
    return order.map((id: string) => inner.sheets[id]).filter(Boolean);
  }
  // 极少数老格式：顶层直接承载单 sheet 的 cellData
  if (layout.cellData) {
    return [
      {
        id: layout.sheetName || 'sheet1',
        name: layout.sheetName || 'Sheet1',
        cellData: layout.cellData,
        rowCount: layout.rowCount,
        colCount: layout.colCount,
        mergedCells: layout.mergedCells || [],
        columnData: layout.columnData || {},
        rowData: layout.rowData || {},
      } as SheetLayoutData,
    ];
  }
  return [];
};

// 判断必填项是否为空（参照 既有规范：required 字段提交时校验非空）
const isEmptyValue = (fieldType: string | undefined, v: any): boolean => {
  if (fieldType === 'checkbox') return !v; // 必填复选框必须勾选
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
};

/**
 * 取单元格字段的「浏览按钮类型」编号。
 * 取值链路：`browserType`（browType，最权威）→ `fieldTypeNum`（fieldHtmlType=3 时即浏览按钮类型）。
 * 拿不到时返回 undefined，由调用方降级为通用「浏览按钮」。
 */
const browserTypeOf = (meta: any): number | undefined => {
  const bt = Number(meta?.browserType ?? 0);
  if (bt > 0) return bt;
  const ft = Number(meta?.fieldTypeNum ?? 0);
  if (ft > 0 && (Number(meta?.fieldHtmlType ?? 0) === 3 || meta?.fieldType === 'browser')) return ft;
  return undefined;
};

/**
 * 字段的中文类型名（用于预览中展示「类型标签 / 占位内容」）。
 * 例：(fieldHtmlType=3, type=1) → 人力资源；(3, 161) → 多人力资源；(4, 1) → 下拉框。
 */
const fieldTypeLabelOf = (meta: any): string => {
  if (!meta) return '';
  const bt = browserTypeOf(meta);
  if (bt != null) return getBrowserTypeLabel(bt) || '浏览按钮';
  if (meta.fieldHtmlType) return getFieldTypeLabel(meta.fieldHtmlType, meta.fieldTypeNum);
  // 旧布局（未带 fieldHtmlType）：按控件类型给一个可读名
  const fallback: Record<string, string> = {
    browser: '浏览按钮', select: '下拉框', radio: '单选框', checkbox: '复选框',
    date: '日期', datetime: '日期时间', number: '数字', wholeNumber: '整数',
    text: '单行文本', textarea: '多行文本', attachment: '附件', richtext: '富文本',
    group: '分组框', custom: '自定义',
  };
  return fallback[String(meta.fieldType)] || '';
};

// ──────────────────────────────────────────────
// 单元格渲染：根据 fieldMeta 返回对应的 Ant Design 组件
// 作为真实表单呈现：
//   fieldAttr=1 只读  → 控件禁用
//   fieldAttr=2 可编辑 → 正常可输入
//   fieldAttr=3 必填  → 可输入 + 红色 * + 提交校验非空
// ──────────────────────────────────────────────

/**
 * 将保存的单元格样式（Univer IStyleData）映射为 React CSS。
 *
 * 关键点：Excel / Univer 的字号单位是「磅（pt）」，而 CSS 用的是 px。
 * 1pt = 4/3 px，若直接把 pt 当 px 用，预览字号会明显小于设计器中的字号，
 * 因此这里统一换算后再下发，保证预览字号与 Excel 配置一致。
 */
const cellStyleToCss = (s: any): React.CSSProperties => {
  if (!s || typeof s !== 'object') return {};
  const css: any = {};
  if (s.ff) css.fontFamily = s.ff;
  if (s.fs && s.fs > 0) css.fontSize = `${Math.round((s.fs * 4) / 3)}px`;
  if (s.cl && s.cl.rgb) css.color = s.cl.rgb;
  if (s.bg && s.bg.rgb) css.background = s.bg.rgb;
  if (s.bl) css.fontWeight = 'bold';
  if (s.it) css.fontStyle = 'italic';
  if (s.ul && s.ul.s && s.st && s.st.s) css.textDecoration = 'underline line-through';
  else if (s.ul && s.ul.s) css.textDecoration = 'underline';
  else if (s.st && s.st.s) css.textDecoration = 'line-through';
  // Univer 的按是「数字枚举」(HorizontalAlign / VerticalAlign)，需映射为 CSS 合法值：
  //   HorizontalAlign: 0=未指定/left 1=left 2=center 3=right 4+=justify
  //   VerticalAlign:   0=未指定/top  1=top   2=middle 3=bottom
  // 若直接 String(s.ht) 会得到 "2" 之类非法值，导致 text-align 失效（居中等按丢失）。
  // 同时兼容历史数据可能直接存字符串（'center'/'left'…）的情况。
  if (s.ht !== undefined && s.ht !== null) {
    const htMap: Record<number, string> = { 0: 'left', 1: 'left', 2: 'center', 3: 'right', 4: 'justify', 5: 'justify', 6: 'justify' };
    const k = typeof s.ht === 'number' ? htMap[s.ht] : String(s.ht).toLowerCase();
    css.textAlign = k === 'justified' ? 'justify' : k;
  }
  if (s.vt !== undefined && s.vt !== null) {
    const vtMap: Record<number, string> = { 0: 'top', 1: 'top', 2: 'middle', 3: 'bottom' };
    css.verticalAlign = typeof s.vt === 'number' ? vtMap[s.vt] : String(s.vt).toLowerCase();
  }
  if (s.tb) css.whiteSpace = 'pre-wrap';
  return css;
};

// ── 预览边框：默认只渲染显式边框，可选极淡辅助网格线 ──
// showGridlines 默认 false；显式 none 永远不画线。
const resolveBorderStyle = (s: any): [string, string] | null => {
  if (s === undefined || s === null || s === 0 || s === '0' || s === 'none' || s === '') return null;
  const MAP: Record<string, [string, string]> = {
    '1': ['1px', 'solid'], '2': ['1px', 'solid'], '3': ['1px', 'dotted'], '4': ['1px', 'dashed'],
    '5': ['2px', 'solid'], '6': ['3px', 'double'], '7': ['3px', 'solid'], '8': ['1px', 'dashed'],
    thin: ['1px', 'solid'], hair: ['1px', 'solid'], dotted: ['1px', 'dotted'], dashed: ['1px', 'dashed'],
    medium: ['2px', 'solid'], thick: ['3px', 'solid'], double: ['3px', 'double'],
    dashDot: ['1px', 'dashed'], dashDotDot: ['1px', 'dashed'], slantDashDot: ['1px', 'dashed'],
  };
  return MAP[String(s)] || ['1px', 'solid'];
};
const borderSideToCss = (side: any): string => {
  if (!side || !side.s) return 'none';
  const bs = resolveBorderStyle(side.s);
  if (!bs) return 'none';
  return `${bs[0]} ${bs[1]} ${side.cl?.rgb || '#000'}`;
};
const cellBorderToCss = (bd: any, showGridlines = false): React.CSSProperties => {
  const fallback = showGridlines ? EXCEL_PREVIEW_TOKENS.border.gridLine : 'none';
  const sideCss = (side: any): string => (side && side.s ? borderSideToCss(side) : fallback);
  if (!bd || typeof bd !== 'object') {
    if (!showGridlines) return {};
    return {
      borderTop: fallback,
      borderRight: fallback,
      borderBottom: fallback,
      borderLeft: fallback,
    };
  }
  return {
    borderTop: sideCss(bd.t),
    borderRight: sideCss(bd.r),
    borderBottom: sideCss(bd.b),
    borderLeft: sideCss(bd.l),
  };
};

// 设计态字段属性/明细标记专用底色：预览属于最终表单，不应泄漏这些编辑器配色。
const DESIGN_FIELD_BACKGROUNDS = new Set(
  [
    EXCEL_PREVIEW_TOKENS.color.readOnlyBg,
    EXCEL_PREVIEW_TOKENS.color.requiredBg,
    '#f0f0f0',
    '#f5f5f5',
    '#fff1f0',
    '#ffffff',
    '#0958d9',
  ].map((c) => String(c).trim().toLowerCase().replace(/\s+/g, '')),
);
const DESIGN_FIELD_TEXT_COLORS = new Set(['#8c8c8c']);
const isDesignFieldBackground = (bg: any): boolean => {
  if (!bg) return false;
  return DESIGN_FIELD_BACKGROUNDS.has(String(bg).trim().toLowerCase().replace(/\s+/g, ''));
};
/** 初始化模板写入的标签底色：预览时应跟随主题（暗黑下改深色），而不是固定浅粉/浅蓝 */
const TEMPLATE_LABEL_BACKGROUNDS = new Set(
  ['#e7f3fc', '#ffffff', '#f8f8f8', '#fbf7e7', '#f6eafb', '#fce9e8', '#fcfde8']
    .map((c) => c.toLowerCase()),
);
const isTemplateLabelBackground = (bg: any): boolean =>
  !!bg && TEMPLATE_LABEL_BACKGROUNDS.has(String(bg).trim().toLowerCase());
/** 只在暗黑主题下让模板标签底色让位给主题变量；浅色下保留 Univer 里设置的样式 */
const shouldUseThemeLabelBg = (): boolean =>
  typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

const isDesignFieldTextColor = (color: any): boolean => {
  if (!color) return false;
  return DESIGN_FIELD_TEXT_COLORS.has(String(color).trim().toLowerCase().replace(/\s+/g, ''));
};

/** 按来源过滤设计态配色：字段/标签格沿用旧规则；用户显式配置（含相同色值）保留 */
const previewCellCss = (cell: any, isFieldLike: boolean): React.CSSProperties => {
  const css: any = cellStyleToCss(cell?.s);
  if (!isFieldLike) return css;
  const source = cell?.styleSource;
  if (source?.bg !== 'user' && isDesignFieldBackground(css.background)) delete css.background;
  if (source?.color !== 'user' && isDesignFieldTextColor(css.color)) delete css.color;
  return css;
};

/**
 * 表单值 → antd DatePicker 需要的 dayjs 对象（空值/非法值统一给 null，交给控件显示空）。
 *
 * <p><b>为什么必须有这一层</b>：表单值在本工程一直以**字符串**形态存取（提交时
 * `collectFieldValues` 直接带走快照里的值），而 antd `DatePicker` 的 `value` 只接受
 * dayjs 对象。直接把字符串喂进去会在 rc-picker 内部抛
 * `TypeError: getUDayjs(...).isValid is not a function`，进而让整个办理页被
 * ErrorBoundary 接管（白屏）。历史数据里还存过 `JSON.stringify(dayjs)` 产生的
 * ISO 串（如 `2026-09-30T16:00:00.000Z`），此处一并兼容。</p>
 */
const toDayjsValue = (v: any) => {
  if (v === undefined || v === null || v === '') {
    return null;
  }
  const d = dayjs(v);
  return d.isValid() ? d : null;
};

/**
 * DatePicker 选值 → 回写表单的字符串形态。
 *
 * <p>与上面的读取侧成对：统一存 `'YYYY-MM-DD'` / `'YYYY-MM-DD HH:mm:ss'` 字符串，
 * 避免把 dayjs 对象序列化进表单快照（会变成 ISO 串，跨时区还会偏移一天）。</p>
 */
const fromDayjsValue = (d: any, withTime?: boolean) =>
  d ? dayjs(d).format(withTime ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD') : null;

const FieldCell: React.FC<{
  cell: CellDataItem;
  row: number;
  col: number;
  sheetId: string;
  value: any;
  onChange: (v: any) => void;
  error?: boolean;
  /** 预览态只读：对应 既有规范 显示/监控/打印布局（layouttype 0/3/4）强制只读 */
  readOnly?: boolean;
  /** 单元格样式（Univer IStyleData），用于让控件沿用 Excel 的字体/颜色/背景 */
  cellStyle?: any;
  /** 可输入控件的 DOM id（{容器 id}__input），供代码块直接取/设值 */
  inputId?: string;
  /** 节点字段权限解析器（审批态渲染包下发） */
  nodePermission?: NodePermissionResolver;
  /** 节点权限 scope：main / dt{idx} / dt{idx}_r{row}（B5 行级）；默认 main */
  scope?: string;
  /** 控件外观变体：Excel 网格内 desktop（默认），手机端列表化布局 mobile */
  variant?: FieldVariant;
  /** 流程实例ID（正文字段首次初始化依赖） */
  instanceId?: any;
  /** 流程定义ID */
  defId?: any;
}> = ({ cell, sheetId, row, col, value, onChange, error, readOnly, cellStyle, inputId, nodePermission, scope, variant, instanceId, defId }) => {
  const meta = cell.fieldMeta;
  // 节点字段权限解析（审批态渲染包下发）：以权限函数替代布尔 readOnly（文档 §3.3-3）
  const nodePerm =
    typeof nodePermission === 'function'
      ? nodePermission(meta?.fieldName || meta?.fieldLabel || '', scope || 'main')
      : undefined;
  const rawValue = cell.v !== null && cell.v !== undefined ? String(cell.v) : '';
  // 字段单元格在设计器中存的是模板占位符（如 "📝 ${xm}"），表示尚未填入真实数据。
  // 预览时应按空值处理，避免把占位符当成输入框的默认值。
  const cleanRaw = rawValue.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
  const displayValue = /^\$\{[^}]+\}$/.test(cleanRaw) ? '' : rawValue;

  // 纯文本/无字段元数据 → 直接显示文字
  // 注意：不要硬编码颜色/字重，否则会覆盖 Excel 单元格样式（外层 <td> 已套用 s）。
  if (!meta) {
    return <span>{displayValue || '\u00A0'}</span>;
  }

  // 标签单元格 → 静态说明文本，不渲染输入控件（与数据绑定字段区分）
  // 同样不硬编码颜色/字重，由外层 <td> 上的 Excel 单元格样式（s）决定颜色与加粗。
  if (meta.cellType === 'label') {
    if (nodePerm?.hidden) return null;
    return <span>{meta.fieldLabel || displayValue || '\u00A0'}</span>;
  }

  // 字段属性以 fieldAttr 为权威（参照 既有规范：0不显示 1只读 2可编辑 3必填），兼容旧 readonly/required 布尔
  const fieldAttr = meta?.fieldAttr;
  // 0=不显示：运行时不渲染该字段（标签格仍显示，保持版式）
  if (fieldAttr === 0) return null;
  // 预览态（readOnly）整体只读：对应 既有规范 显示/监控/打印布局（layouttype 0/3/4）强制只读
  // 节点权限基线：节点权限 > fieldAttr > Excel 样式 > 默认（文档 §3.3-4）
  const disabled = !!readOnly || fieldAttr === 1 || meta?.readonly === true || meta?.onlyShow === true || !!nodePerm?.readonly;
  // 必填校验未通过 → 控件红色边框（必填 * 与错误文案由外层 Form.Item 统一渲染）
  const status = error ? 'error' : '';
  // 节点权限：隐藏（perm=0）→ 不渲染数据输入控件（标签格由上层一同隐藏）
  if (nodePerm?.hidden) return null;

  // 沿用 Excel 单元格样式：AntD 的 Input / Select 等控件**不会继承** <td> 的 font，
  // 必须把字体/字号/字重显式下发到控件本体，否则预览里全是 AntD 默认字体，
  // 与 Excel 配置的字体不一致。
  const excelCss: any = previewCellCss(cell, true);
  const excelFont: React.CSSProperties = {
    ...(excelCss.fontFamily ? { fontFamily: excelCss.fontFamily } : {}),
    ...(excelCss.fontSize ? { fontSize: excelCss.fontSize } : {}),
    ...(excelCss.fontWeight ? { fontWeight: excelCss.fontWeight } : {}),
    ...(excelCss.fontStyle ? { fontStyle: excelCss.fontStyle } : {}),
    ...(excelCss.textDecoration ? { textDecoration: excelCss.textDecoration } : {}),
    ...(excelCss.textAlign ? { textAlign: excelCss.textAlign } : {}),
  };

  // 控件只沿用 Excel 单元格样式；设计态字段属性底色/灰字不进入最终表单。
  // 用户显式选择同色时（styleSource）视为用户样式，不被过滤。
  const controlBackground = excelCss.background;
  const controlColor = excelCss.color;
  const fieldStyle: React.CSSProperties = {
    width: '100%',
    background: controlBackground || 'transparent',
    borderColor: disabled ? EXCEL_PREVIEW_TOKENS.color.readOnlyBorder : FIELD_COLOR.border,
    ...(disabled && !controlColor ? { color: '#999' } : {}),
    ...(controlColor ? { color: controlColor } : {}),
    ...excelFont,
  };

  // ★ 字段控件统一走共享层 FieldControl（全项目唯一渲染入口）。
  //   本组件退化为「容器适配层」：只负责 <td> 布局、Excel 单元格样式、节点权限与校验红框，
  //   不再自行 switch 字段类型（新增/修改类型改共享层即可，所有页面生效）。
  //   variant：Excel 网格内用 desktop（紧凑控件适配窄单元格），
  //   手机端列表化布局传 mobile（触控友好控件），两端 props 契约完全一致。
  const body = (
    <FieldControl
      controlType={(meta.fieldType || 'text') as ControlType}
      // 展示型类型（富文本 / 分组 / 自定义链接）沿用单元格原始值（已剔除模板占位符）
      value={DISPLAY_ONLY_TYPES.includes(meta.fieldType) ? displayValue : value}
      onChange={onChange}
      options={(meta.options || []).map((o: any) => ({ label: o.label, value: o.value }))}
      disabled={disabled}
      readOnly={readOnly}
      placeholder={meta.placeholder}
      status={status}
      browserType={browserTypeOf(meta)}
      maxLength={meta.length || 200}
      inputId={inputId}
      style={fieldStyle}
      variant={variant}
      instanceId={instanceId}
      defId={defId}
    />
  );

  // 只返回控件本身：标签、必填 * 与错误提示统一由外层 Form.Item 渲染
  return <>{body}</>;
};

// ──────────────────────────────────────────────
// Sheet 预览「表单」组件 — 按ExcelDesign 预览格式
//
// 参照 既有规范：外部系统同类实现
// 既有规范 以 <table className="excelMainTable"> 渲染 Excel 布局：
//   - <colgroup> 列宽 + <tbody> 每行 <tr>（高度=行高）
//   - 每格 <td>（携带 rowSpan/colSpan 还原合并单元格）
//   - 单元格内容：标签(etype=2)→文本；字段(etype=3)→控件；静态文本→文本
// 本组件等比还原该网格结构（保留 Excel 行列与合并单元格），而非把字段拍平成横向表单。
// ──────────────────────────────────────────────

// 渲染「插入」类元素格：按 elementType 还原展示形态（elementConfig ≈ 既有规范 的 jsonparam）。
// 未配置关键参数时退化为占位提示，避免预览出现空白难以排查。
const renderElementNode = (
  meta: any,
  displayValue: string,
): React.ReactNode => {
  const cfg = (meta && meta.elementConfig) || {};
  const placeholder = (text: string) => <span style={{ color: '#bbb', fontSize: 12 }}>{text}</span>;
  switch (meta?.elementType) {
    // 9 类主元素：各自的渲染组件见 ./ElementNodes.tsx（按外部系统同类单元格组件 / 外部系统同类实现）
    case 'image':
      return <ImageElement cfg={cfg} />;
    case 'link':
      return <LinkElement cfg={cfg} fallback={displayValue} />;
    case 'iframe':
      return <IframeArea cfg={cfg} />;
    case 'multilang':
      return <MultiLangLabel cfg={cfg} />;
    case 'tab':
      return <TabElement cfg={cfg} />;
    case 'note':
      return <NoteTip cfg={cfg} fallback={displayValue} />;
    case 'barcode':
      return <BarcodeImage cfg={cfg} fallback={displayValue} />;
    case 'portal':
      return <PortalElement cfg={cfg} />;
    case 'text':
      return <TextElement cfg={cfg} fallback={displayValue} />;
    // 既有规范 etype 8/9/10、18~22 明细周边元素：由明细表渲染链消费，这里给出可识别的标签占位
    case 'detailTitle':
    case 'detailTail':
    case 'detailButtons':
    case 'sumName':
    case 'sumValue':
    case 'checkAll':
    case 'checkSingle':
    case 'serialNum': {
      const label = String(
        cfg.content || cfg.field || (Array.isArray(cfg.buttons) ? cfg.buttons.join(',') : '') || '',
      ).trim();
      return (
        <span style={{ color: EXCEL_PREVIEW_TOKENS.color.label, fontSize: 12 }}>
          {label || placeholder('明细元素（未配置）')}
        </span>
      );
    }
    default:
      return <span>{cfg.content || displayValue || ' '}</span>;
  }
};

/**
 * 由「表单值 key 前缀」推导节点权限 scope（B5 行级）：
 *   ''                → main（主表）
 *   'dt{idx}__'       → dt{idx}（明细表级）
 *   'dt{idx}__r{n}__' → dt{idx}_r{n}（明细行级）
 * 解析器按 scope 做回退：dt{idx}_r{row} → dt{idx} → main。
 */
const scopeFromPrefix = (prefix?: string): string => {
  if (!prefix) return 'main';
  const s = prefix.replace(/__/g, '_').replace(/_+$/, '');
  return s || 'main';
};

// 渲染单元格内容：标签文本 / 字段控件 / 静态文本
const renderCellNode = (
  cell: CellDataItem,
  key: string,
  sheetId: string,
  formValues: Record<string, any>,
  errors: Record<string, boolean>,
  onFieldChange: (k: string, v: any) => void,
  readOnly: boolean,
  requiredStar: boolean,
  /** 本 sheet 的「表单值 key → DOM id」映射，用于给字段格/表头格挂上唯一 id */
  domIds?: Record<string, FieldDomIds>,
  /** 节点权限解析器（字段必填/可见性等），由上层 SheetPreviewForm / MobileSheetForm 透传 */
  nodePermission?: NodePermissionResolver,
  /** 节点权限 scope（main / dt{idx} / dt{idx}_r{row}），B5 行级；默认 main */
  scope?: string,
  /** 控件外观变体：Excel 网格内传 desktop（默认），手机端列表化布局传 mobile */
  variant?: FieldVariant,
  /** 流程实例ID（正文字段首次初始化依赖） */
  instanceId?: any,
  /** 流程定义ID */
  defId?: any,
  /** 公式格「触发动作」回调（焦点/失焦/单击/双击/移入/移出）：把计算结果写入目标字段 */
  onFormulaTrigger?: (cell: CellDataItem, row: number, col: number) => void,
  /** 公式格所在行 / 列（触发动作定位用） */
  cellRow?: number,
  cellCol?: number,
): React.ReactNode => {
  const meta = cell.fieldMeta;
  const rawValue = cell.v !== null && cell.v !== undefined ? String(cell.v) : '';
  const cfg = getFormulaConfig(cell);
  const formulaLike = !!(cell.f || /^\s*=/.test(rawValue));
  // 字段格上挂公式且声明了目标字段：这是「公式配置格」，不是结果显示格。
  // 结果由运行期回写落到 destField 控件上；本格仍按普通字段格渲染，避免把字段变成只读文本。
  const fieldFormulaConfig = formulaLike && meta?.cellType === 'field' && getFormulaDestFields(cfg).length > 0;
  // 公式格：effectiveSheet 已按当前 formValues 把 v 换成计算结果，这里直接显示结果，
  // 不再走字段占位符 ${...} / FieldCell 分支（否则公式格会显示空白或旧快照）。
  // 错误值（#CYCLE! / #DIV/0! / #VALUE! / #NAME? / #ERROR!）也如实呈现，便于定位。
  if (formulaLike && !fieldFormulaConfig) {
    // 金额大写显示（既有规范 numberChangeToChinese）：仅影响显示，写入目标字段的仍是数值
    let display = rawValue;
    if (cfg.chinese === true) {
      const num = Number(cell.v);
      if (Number.isFinite(num)) display = numberToChineseCapital(num);
    }
    // 触发时机（既有规范 的 7 种触发动作）：'change' 已由全量重算覆盖，其余按事件即时算一次
    const trigger = cfg.trigger && cfg.trigger !== 'change' ? cfg.trigger : null;
    const fire = () => {
      if (cellRow != null && cellCol != null) onFormulaTrigger?.(cell, cellRow, cellCol);
    };
    const triggerLabel: Record<string, string> = {
      focus: '获得焦点时计算',
      blur: '失去焦点时计算',
      click: '单击时计算',
      dblclick: '双击时计算',
      mouseenter: '移入时计算',
      mouseleave: '移出时计算',
    };
    return (
      <span
        tabIndex={trigger ? 0 : undefined}
        onFocus={trigger === 'focus' ? fire : undefined}
        onBlur={trigger === 'blur' ? fire : undefined}
        onClick={trigger === 'click' ? fire : undefined}
        onDoubleClick={trigger === 'dblclick' ? fire : undefined}
        onMouseEnter={trigger === 'mouseenter' ? fire : undefined}
        onMouseLeave={trigger === 'mouseleave' ? fire : undefined}
        title={trigger ? triggerLabel[trigger] : undefined}
        style={{ cursor: trigger ? 'pointer' : undefined }}
      >
        {display || ' '}
      </span>
    );
  }
  const cleanRaw = rawValue.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
  // 只读预览（ExcelPreview 为纯 HTML 表格，不挂载 Univer，不执行公式引擎）。
  // 公式显示格（非字段、值形如 ${xxx}）取引用字段值展示；但「字段格」（cellType==='field'）
  // 是用户输入控件，绝不能被当成公式只读展示 —— 否则创建/审批表单的所有字段都会变成不可填写的空格。
  const isFieldCell = meta?.cellType === 'field';
  const formulaVar =
    !isFieldCell && /^\$\{[^}]+\}$/.test(cleanRaw) ? cleanRaw.slice(2, -1).trim() : undefined;
  if (formulaVar != null) {
    const raw = formValues?.[formulaVar];
    const resolved = raw === undefined || raw === null || raw === '' ? '' : String(raw);
    return <span>{resolved || ' '}</span>;
  }
  const displayValue = /^\$\{[^}]+\}$/.test(cleanRaw) ? '' : rawValue;

  // 纯文本 / 无字段元数据
  if (!meta) {
    return <span>{displayValue || ' '}</span>;
  }
  // 明细表标记格 → 预览彻底隐藏；真正的布局在下方嵌套区块渲染。
  if (meta.cellType === 'detailTableMarker') return null;
  // 元素格（图片 / 链接 / Iframe / 二维码 …）：按 elementType 还原各自的展示形态
  // （代码块已改为布局级脚本，不再作为单元格元素，见 utils/runLayoutScript.ts）
  if (meta.cellType === 'element') {
    // 透传运行期上下文：Iframe 变量插值、条码 $字段名$ 替换都需要
    return renderElementNode(meta, displayValue);
  }
  // 标签单元格 → 静态说明文本（必填 * 由 requiredStar 控制，* 在标签后）
  // 挂 id / data-*：表头（字段名）同样要能被代码块访问（改名、隐藏、校验提示等）
  if (meta.cellType === 'label') {
    const lbIds = domIds?.[key];
    return (
      <span
        {...(lbIds ? { id: lbIds.id, ...domDataProps(lbIds) } : {})}
        style={{ display: 'inline-block', width: '100%' }}
      >
        {meta.fieldLabel || displayValue || ' '}
        {requiredStar && <span style={{ color: EXCEL_PREVIEW_TOKENS.color.required, marginLeft: 2 }}>*</span>}
      </span>
    );
  }
  // 字段单元格 → 渲染控件（必填校验红色边框由 FieldCell 处理）
  const err = !!errors[key];
  const ids = domIds?.[key];
  const fieldNode = (
    <FieldCell
      cell={cell}
      row={0}
      col={0}
      sheetId={sheetId}
      value={formValues[key]}
      onChange={(v) => onFieldChange(key, v)}
      error={err}
      readOnly={readOnly}
      nodePermission={nodePermission}
      scope={scope}
      cellStyle={cell.s}
      inputId={ids?.inputId}
      variant={variant}
      instanceId={instanceId}
      defId={defId}
    />
  );
  if (!ids) return fieldNode;
  // 外层容器统一挂 id：保证任意控件类型（含 Radio / Checkbox / 自定义）都有稳定宿主，
  // 代码块既能操作容器（显隐、样式），也能通过 {id}__input 直接取/设值。
  return (
    <span id={ids.id} {...domDataProps(ids)} style={{ display: 'inline-block', width: '100%' }}>
      {fieldNode}
    </span>
  );
};

// ──────────────────────────────────────────────
// 标签页：配置解析 + 受控切换（PC / 手机端共用）
//
// 既有规范 模型（按）：
//   主表某单元格挂 `tab` 容器（name/style/defshow/areaheight/order_N="tab_1,页签A"），
//   **每个页签的内容是一张独立表** `etables['tab_1']`（本项目落为 layout.tabTables[tabId]）。
//   → 切换页签 = 换一张独立表的内容，与 既有规范「一次性渲染各页容器 + 按 tabid 显隐」等价。
//
// 兼容：历史布局用「行区间划分同一张表」（elementConfig.tabs/tabRows），
//   该模式仍按行过滤渲染（page 模型），两套模型由 parseTabGroup 是否返回结果区分。
//
// PC（SheetPreviewForm）与手机（MobileSheetForm）两端共用本 Hook，保证：
//   ① 选中态唯一（受控），不会出现两套选中态；
//   ② 两端口径一致。
// ──────────────────────────────────────────────
const useTabbedSheet = (
  sheet: SheetLayoutData,
  formValues: Record<string, any>,
  keyPrefix = '',
  tabTables?: Record<string, any>,
  formulaFieldValueResolver?: FormulaFieldValueResolver,
) => {
  // 自定义函数（workflow_formula）：由 ExcelPreview 顶层 Provider 下发
  const customFns = useCustomFunctionContext();
  // 公式求值用的表单值快照：仅「指定了触发字段」的公式才冻结快照按需更新；
  // 未配置触发字段（值改变/载入时）必须用最新 formValues，否则公式永远拿首次空值 → 不生效。
  const formulaValuesRef = useRef<Record<string, any> | null>(null);
  const formulaInputValues = useMemo(() => {
    if (!formulaValuesRef.current) {
      formulaValuesRef.current = formValues;
      return formValues;
    }
    const names = new Set<string>();
    let hasChangeTrigger = false;
    Object.entries(sheet.cellData || {}).forEach(([, row]) => {
      Object.entries(row || {}).forEach(([, c]) => {
        getFormulaConfigs(c).forEach((cfg) => {
          const trigger = String((cfg as any).trigger || '').trim();
          if (!trigger || trigger === 'change') hasChangeTrigger = true;
          getFormulaTriggerRefs(cfg).forEach((n) => names.add(String(n)));
        });
      });
    });
    if (!names.size) {
      if (hasChangeTrigger) formulaValuesRef.current = formValues;
      return formulaValuesRef.current;
    }
    const keys = collectTriggerValueKeys(Array.from(names), sheet, keyPrefix || '');
    const changed = keys.some((k) => !Object.is((formulaValuesRef.current as any)[k], formValues[k]));
    if (changed) formulaValuesRef.current = formValues;
    return formulaValuesRef.current;
  }, [sheet, formValues, keyPrefix]);
  const tabCell = useMemo(() => findTabCellPos(sheet.cellData), [sheet]);
  const tabCfg = tabCell?.config ?? null;
  const tabRow = tabCell?.row ?? null;
  // 页签元素所在列：预览只替换这一个单元格，避免整行覆盖同行其它字段（如 B6/D6）
  const tabCol = tabCell?.col ?? null;
  // 既有规范 风格页签容器（order_N + 独立表）；无 order_N → null（走旧行区间方案）
  const group = useMemo(() => parseTabGroup(tabCell?.raw || {}), [tabCell?.raw]);
  const tabCount = group ? group.tabs.length : (tabCfg?.pages.length ?? 0);
  const [activeTab, setActiveTab] = useState<number>(group ? group.defShow : (tabCfg?.defaultIndex ?? 0));
  // 边界：配置变化（增删页 / 改默认页）后把 activeTab 收敛到合法范围
  useEffect(() => {
    const max = Math.max(0, tabCount - 1);
    setActiveTab((prev) => Math.max(0, Math.min(max, Number.isFinite(prev) ? prev : 0)));
  }, [tabCount]);
  const effectiveSheet = useMemo(() => {
    // ① 先在**完整布局**上求值（按：所有标签页内容一次性渲染、值都在，只是容器 display:none）。
    //    若先按页过滤再求值，引用其它页单元格的公式会取到 0（此前 SUM(A2:A3) 恒为 0 的根因）。
    //    依赖 formValues：字段值一变即整表重算；公式引用公式由 DFS 收敛，循环返回 #CYCLE!。
    const resolved: any = {
      ...sheet,
      cellData: resolveSheetFormulas(
        (sheet.cellData || {}) as any,
        sheet.id || 'sheet1',
        formulaInputValues,
        keyPrefix,
        customFns,
        formulaFieldValueResolver,
      ),
    };
    // ② 旧方案：按当前页的行区间过滤渲染范围；页签所在行【始终保留】。
    //    既有规范 方案（group）：主表整表渲染，页签内容是独立表，不做行过滤。
    if (group || !tabCfg?.pages.length || tabRow == null) return resolved;
    const page = tabCfg.pages[Math.max(0, Math.min(activeTab, tabCfg.pages.length - 1))];
    if (!page) return resolved;
    const cellData: Record<string, any> = {};
    Object.entries(resolved.cellData || {}).forEach(([rk, row]) => {
      const r = Number(rk);
      if (r === tabRow || (r >= page.startRow && r <= page.endRow)) cellData[rk] = row;
    });
    return { ...resolved, cellData };
  }, [sheet, tabCfg, group, tabRow, activeTab, formulaInputValues, keyPrefix, customFns, formulaFieldValueResolver]);
  // 既有规范 方案：当前页签对应的独立表布局
  const activeTabLayout = useMemo(() => {
    if (!group || !tabTables) return null;
    const item = group.tabs[Math.max(0, Math.min(activeTab, group.tabs.length - 1))];
    if (!item) return null;
    return tabTables[item.id] || null;
  }, [group, tabTables, activeTab]);
  return { tabCfg, tabGroup: group, tabRow, tabCol, activeTab, setActiveTab, effectiveSheet, activeTabLayout };
};

/**
 * 标签头（PC / 手机端共用）。
 * 样式由样式 id 决定：-1~-6 为 既有规范 内置 6 套（CSS 渐变等价实现），0 为自定义（按workflow_tabstyle）。
 */
const TabHeader: React.FC<{
  tabCfg: TabConfig | null;
  group?: TabGroupConfig | null;
  activeTab: number;
  onChange: (index: number) => void;
  mobile?: boolean;
  /** PC 端与页签内容同行并排：右侧分隔线替代底部横线，且不脱离文档流 */
  inline?: boolean;
}> = ({ tabCfg, group, activeTab, onChange, mobile, inline }) => {
  const names = group ? group.tabs.map((t) => t.name) : (tabCfg?.pages || []).map((p) => p.name);
  if (!names.length) return null;
  return (
    <div
      role="tablist"
      style={{
        display: 'flex',
        gap: mobile ? EXCEL_PREVIEW_TOKENS.space.sm : EXCEL_PREVIEW_TOKENS.space.xs,
        // 页签名列表始终单行展示：窄单元格/多页签时横向滚动，避免按钮换行到第二行。
        flexWrap: 'nowrap',
        overflowX: 'auto',
        padding: mobile
          ? `${EXCEL_PREVIEW_TOKENS.space.sm}px ${EXCEL_PREVIEW_TOKENS.space.sm}px`
          : `${EXCEL_PREVIEW_TOKENS.space.sm}px ${EXCEL_PREVIEW_TOKENS.space.md}px`,
        borderBottom: inline ? undefined : EXCEL_PREVIEW_TOKENS.border.divider,
        borderRight: inline ? EXCEL_PREVIEW_TOKENS.border.divider : undefined,
        position: inline ? 'relative' : 'sticky',
        left: inline ? undefined : 0,
        flex: inline ? '0 0 auto' : undefined,
        alignSelf: inline ? 'stretch' : undefined,
        background: EXCEL_PREVIEW_TOKENS.surface.page,
        zIndex: 2,
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {names.map((name, i) => {
        const selected = i === activeTab;
        const rawStyle = group ? tabStyleCss(group.styleId, group.custom, selected) : tabStyleToCss(tabCfg!, selected);
        return (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(i)}
            style={{
              background: 'transparent',
              border: 'none',
              borderBottom: selected ? EXCEL_PREVIEW_TOKENS.border.activeTab : '2px solid transparent',
              borderRadius: 0,
              boxShadow: 'none',
              padding: mobile
                ? `${EXCEL_PREVIEW_TOKENS.space.xs + 1}px ${EXCEL_PREVIEW_TOKENS.space.md}px`
                : `${EXCEL_PREVIEW_TOKENS.space.xs}px ${EXCEL_PREVIEW_TOKENS.space.lg - 2}px`,
              color: selected ? EXCEL_PREVIEW_TOKENS.color.value : EXCEL_PREVIEW_TOKENS.color.label,
              fontSize: EXCEL_PREVIEW_TOKENS.font.tab,
              fontWeight: selected ? 600 : 400,
              fontFamily: rawStyle.fontFamily,
              fontStyle: rawStyle.fontStyle,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flex: '0 0 auto',
            }}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
};

const SheetPreviewForm: React.FC<{
  sheet: SheetLayoutData;
  formValues: Record<string, any>;
  errors: Record<string, boolean>;
  onFieldChange: (key: string, v: any) => void;
  readOnly?: boolean;
  /** 表单值 key 前缀：主表传空，明细表子画布传 'dt{idx}__'，避免命名空间冲突 */
  keyPrefix?: string;
  /** 明细表内嵌表格：列宽按容器自适应，只有压到最小列宽仍放不下时才滚动 */
  adaptiveWidth?: boolean;
  /** 内联嵌套明细表：idx → 子画布布局；传入后，主表中含 detailTableMarker 标记的行会在其下方
   *  直接渲染对应明细表块（数据关联位置可见，按明细表紧贴标记渲染的行为）。
   *  仅主表画布传入；明细表子画布自身不再二次内联。 */
  inlineDetailTables?: Record<number, any>;
  /** 全部明细表布局（含无标记明细表），供公式跨表定位使用 */
  allDetailTables?: Record<number, any>;
  /** 带作用域的字段值解析器（main::field / dt1::field） */
  formulaFieldValueResolver?: FormulaFieldValueResolver;
  /** 按 keyPrefix 生成行级解析器（dt{idx}__r{n}__ → 对应明细行） */
  formulaFieldValueResolverForPrefix?: (prefix: string) => FormulaFieldValueResolver;
  /** 各明细表当前行数（内联明细表多行） */
  detailRowCounts?: Record<number, number>;
  onAddDetailRow?: (idx: number) => void;
  onCopyDetailRow?: (idx: number, rowIdx: number) => void;
  onDeleteDetailRow?: (idx: number, rowIdx: number) => void;
  /** 各明细表已选中的行（批量删除） */
  detailSelectedRows?: Record<number, number[]>;
  onToggleDetailRow?: (idx: number, rowIdx: number, checked: boolean) => void;
  onToggleAllDetailRows?: (idx: number, checked: boolean) => void;
  onDeleteSelectedDetailRows?: (idx: number) => void;
  /** 节点权限解析器（预览态用于判断字段必填等），由上层 ExcelPreview 透传 */
  nodePermission?: NodePermissionResolver;
  /** 可选极淡辅助网格线，默认关闭；仅影响未显式设置边框的单元格 */
  showGridlines?: boolean;
  /** 流程实例ID（正文字段首次初始化依赖） */
  instanceId?: any;
  /** 流程定义ID */
  defId?: any;
  /** 页签容器内容表（既有规范 etables.tab_N → layout.tabTables[tabId]）：每个页签一张独立 Excel */
  tabTables?: Record<string, any>;
  /** 每个页签自己的明细表布局：tabDetailTables[tabId][明细表序号] */
  tabDetailTables?: Record<string, Record<number, any>>;
}> = ({
  sheet,
  formValues,
  errors,
  onFieldChange,
  readOnly,
  keyPrefix,
  inlineDetailTables,
  allDetailTables,
  formulaFieldValueResolver,
  formulaFieldValueResolverForPrefix,
  detailRowCounts,
  onAddDetailRow,
  onCopyDetailRow,
  onDeleteDetailRow,
  detailSelectedRows,
  onToggleDetailRow,
  onToggleAllDetailRows,
  onDeleteSelectedDetailRows,
  nodePermission,
  showGridlines,
  instanceId,
  defId,
  tabTables,
  tabDetailTables,
  adaptiveWidth,
}) => {
  // 自定义函数（workflow_formula）：供触发动作求值使用
  const customFns = useCustomFunctionContext();
  const detailTablesForFormula = allDetailTables || inlineDetailTables;
  // 明细行画布必须用本行值解析 dt{idx}::field，不能固定取 r0
  const rowFormulaFieldValueResolver = useMemo(
    () => formulaFieldValueResolverForPrefix?.(keyPrefix || '') || formulaFieldValueResolver,
    [formulaFieldValueResolverForPrefix, keyPrefix, formulaFieldValueResolver],
  );
  // 触发字段变化检测：null 表示首次渲染，需要计算一次
  const prevFormulaValuesRef = useRef<Record<string, any> | null>(null);
  // ── 标签页区域（既有规范 etype 12，外部系统同类实现 的等价实现）──
  // 标签配置解析 + 受控选中态 + 行区间过滤统一放在 useTabbedSheet（PC/手机端共用），
  // 保证两端口径一致、选中态唯一。
  const { tabCfg, tabGroup, tabRow, tabCol, activeTab, setActiveTab, effectiveSheet, activeTabLayout } = useTabbedSheet(
    sheet,
    formValues,
    keyPrefix,
    tabTables,
    rowFormulaFieldValueResolver,
  );

  // 字段 / 表头 DOM id 映射：按「作用域 + 类型 + 字段名」生成唯一 id（见 utils/fieldDomId.ts）
  // 仍基于原始 sheet（而非 effectiveSheet），保证切换标签页前后 DOM id 稳定，布局代码块不失效。
  const domIdMap = useMemo(() => buildDomIdMap(sheet, keyPrefix), [sheet, keyPrefix]);

  // 公式格「触发动作」：立即算一次并把结果写入目标字段（按destfield 赋值语义）
  const handleFormulaTrigger = useCallback(
    (cell: CellDataItem, row: number, col: number) => {
      const cfg = getFormulaConfig(cell);
      const dests = getFormulaDestRefs(cfg);
      if (!dests.length) return;
      const result = evaluateFormulaCell(
        (sheet.cellData || {}) as any,
        sheet.id || 'sheet1',
        row,
        col,
        formValues,
        keyPrefix || '',
        customFns,
        rowFormulaFieldValueResolver,
      );
      if (result === undefined || result === null) return;
      dests.forEach((dest) => {
        const targetKey = findFormulaTargetKey(dest, sheet, keyPrefix || '', detailTablesForFormula, tabTables);
        if (targetKey) onFieldChange(targetKey, result);
      });
    },
    [sheet, formValues, keyPrefix, onFieldChange, customFns, detailTablesForFormula, tabTables, rowFormulaFieldValueResolver],
  );

  // 公式结果实时回写到目标字段（change/未配置触发动作走全量重算；其它触发由 handleFormulaTrigger 处理）
  // 历史实现只在提交时 collectFormulaResults，预览态目标字段看不到计算结果。
  useEffect(() => {
    const sheetId = sheet.id || 'sheet1';
    const cellData = (sheet.cellData || {}) as Record<string, Record<string, CellDataItem>>;
    const resolved = resolveSheetFormulas(cellData, sheetId, formValues, keyPrefix || '', customFns, rowFormulaFieldValueResolver);
    const coordByField = new Map<string, string>();
    Object.entries(cellData).forEach(([rk, row]) => {
      Object.entries(row || {}).forEach(([ck, c]) => {
        const fn = (c as any)?.fieldMeta?.fieldName;
        if (fn && ((c as any)?.fieldMeta?.cellType === 'field' || !coordByField.has(String(fn)))) {
          coordByField.set(String(fn), `${rk}_${ck}`);
        }
      });
    });
    const cellGetter: CellGetter = (rr, cc) => {
      const fv = formValues?.[`${keyPrefix || ''}${cellKey(sheetId, rr, cc)}`];
      if (fv !== undefined && fv !== null && fv !== '') return fv;
      return (resolved as any)?.[String(rr)]?.[String(cc)]?.v ?? 0;
    };
    const fieldGetter: FieldGetter = (name) => {
      const scoped = rowFormulaFieldValueResolver?.(name);
      if (scoped !== undefined && scoped !== null && scoped !== '') return scoped;
      const direct = formValues?.[name];
      if (direct !== undefined && direct !== null && direct !== '') return direct;
      const { name: plainName } = parseFormulaFieldRef(name);
      const coord = coordByField.get(plainName) || coordByField.get(String(name));
      if (coord) {
        const [rk, ck] = coord.split('_');
        return cellGetter(Number(rk), Number(ck));
      }
      return 0;
    };
    const prev = prevFormulaValuesRef.current;
    const shouldEvaluate = (cfg: FormulaConfig): boolean => {
      // 首次载入必算；未配置触发字段（或「值改变」）等价于任意字段变化都重算，
      // 与公式弹框「触发动作：值改变/载入时」口径一致，不能冻结首次值导致公式不生效。
      if (!prev) return true;
      const names = getFormulaTriggerRefs(cfg);
      const trigger = String((cfg as any).trigger || '').trim();
      if (!names.length && trigger && trigger !== 'change') return false;
      if (!names.length) return true;
      const keys = collectTriggerValueKeys(names, sheet, keyPrefix || '', detailTablesForFormula, tabTables, detailRowCounts);
      return keys.some((k) => !Object.is(prev[k], formValues[k]));
    };
    const updates: Record<string, any> = {};
    const isMainCanvas = !keyPrefix;
    Object.entries(cellData).forEach(([rk, row]) => {
      Object.entries(row || {}).forEach(([ck, cell]) => {
        const list = getFormulaConfigs(cell);
        if (!list.length) return;
        list.forEach((cfg) => {
          const dests = getFormulaDestRefs(cfg);
          if (!dests.length) return;
          if (cfg.trigger && cfg.trigger !== 'change') return;
          if (!shouldEvaluate(cfg)) return;
          const expr = String(cfg.expr || (cell as any).f || (cell as any).v || '').trim();
          if (!expr) return;
          const scopes = formulaDetailScopes(cfg, expr);
          // 主表画布上的公式按涉及到的明细表行数逐行求值；明细行画布只算当前行
          const maxRow = isMainCanvas && scopes.length
            ? Math.max(...scopes.map((s) => detailRowCounts?.[Number(s.slice(2))] ?? 1))
            : 1;
          const primaryScope = scopes[0];
          for (let n = 0; n < maxRow; n++) {
            const rowResolver = n === 0 && !primaryScope
              ? rowFormulaFieldValueResolver
              : (primaryScope
                ? formulaFieldValueResolverForPrefix?.(`${primaryScope}__r${n}__`)
                : rowFormulaFieldValueResolver) || rowFormulaFieldValueResolver;
            const rowFieldGetter: FieldGetter = (name) => {
              const scoped = rowResolver?.(name);
              if (scoped !== undefined && scoped !== null && scoped !== '') return scoped;
              // 明细行没有值时不能再回退到 r0，否则所有行都会算成第一行
              const { scope } = parseFormulaFieldRef(name);
              if (scope && /^dt\d+$/.test(scope)) return 0;
              return fieldGetter(name);
            };
            let result: any;
            try {
              result = evaluateFormula(expr, cellGetter, rowFieldGetter, customFns);
              if (!keyPrefix && expr.includes('eeramt')) {
              }
            }
            catch { continue; }
            if (result === undefined || result === null) continue;
            dests.forEach((dest) => {
              const { scope: destScope } = parseFormulaFieldRef(dest);
              const isDetailDest = !!destScope && /^dt\d+$/.test(destScope);
              // 主表目标只读首行结果；明细目标逐行写入
              if (isMainCanvas && !isDetailDest && n > 0) return;
              const key = findFormulaTargetKey(
                dest, sheet, keyPrefix || '', detailTablesForFormula, tabTables,
                isDetailDest ? n : undefined,
              );
              if (key) updates[key] = result;
            });
          }
        });
      });
    });
    prevFormulaValuesRef.current = { ...formValues, ...updates };
    Object.entries(updates).forEach(([key, value]) => {
      if (!Object.is(formValues[key], value)) onFieldChange(key, value);
    });
  }, [sheet, formValues, keyPrefix, customFns, onFieldChange, detailTablesForFormula, tabTables, detailRowCounts, rowFormulaFieldValueResolver, formulaFieldValueResolverForPrefix]);

  // 节点权限 scope（B5 行级）：由 keyPrefix 推导（主表 main / 明细表 dt{idx} / 明细行 dt{idx}_r{row}）
  const scope = scopeFromPrefix(keyPrefix);

  const model = useMemo(() => {
    // 标签页联动：只把当前页的行交给网格模型（PC 端）
    const cellData = effectiveSheet.cellData || {};
    const mergedCells = effectiveSheet.mergedCells || [];

    // 收集有值格子（仅当前页行），并算实际占用行范围（含合并覆盖区域）
    const localGrid: Record<number, Record<number, CellDataItem>> = {};
    let minRow = Infinity, maxRow = -Infinity;
    Object.entries(cellData).forEach(([rk, rowData]) => {
      const r = parseInt(rk, 10);
      if (isNaN(r)) return;
      localGrid[r] = localGrid[r] || {};
      Object.entries(rowData || {}).forEach(([ck, c]) => {
        const col = parseInt(ck, 10);
        if (isNaN(col)) return;
        localGrid[r][col] = c as CellDataItem;
        if (r < minRow) minRow = r;
        if (r > maxRow) maxRow = r;
      });
    });

    // 列范围取「整张 sheet」已用列的并集（而非仅当前页）：切换标签页时网格宽度一致，
    // 页签头所在行才能始终满宽；仅纳入有单元格的列，不会出现空列爆炸。
    let minCol = Infinity, maxCol = -Infinity;
    Object.entries(sheet.cellData || {}).forEach(([, rowData]) => {
      Object.keys(rowData || {}).forEach((ck) => {
        const col = parseInt(ck, 10);
        if (isNaN(col)) return;
        if (col < minCol) minCol = col;
        if (col > maxCol) maxCol = col;
      });
    });

    // 合并单元格：原点映射 + 被覆盖格集合（用于还原 Excel 网格合并）
    const cov = new Set<string>();
    const mMap = new Map<string, { rowSpan: number; colSpan: number }>();
    mergedCells.forEach((m: any) => {
      mMap.set(`${m.row}_${m.col}`, { rowSpan: m.rowSpan, colSpan: m.colSpan });
      for (let dr = 0; dr < m.rowSpan; dr++) {
        for (let dc = 0; dc < m.colSpan; dc++) {
          if (dr === 0 && dc === 0) continue;
          const rr = m.row + dr, cc = m.col + dc;
          cov.add(`${rr}_${cc}`);
          if (rr > maxRow) maxRow = rr;
          if (cc > maxCol) maxCol = cc;
        }
      }
    });

    const r0 = isFinite(minRow) ? minRow : 0;
    const r1 = maxRow >= minRow ? maxRow : (effectiveSheet.rowCount || 1) - 1;
    const c0 = isFinite(minCol) ? minCol : 0;
    const c1 = maxCol >= minCol ? maxCol : (effectiveSheet.colCount || 1) - 1;

    // 必填标签集合：必填字段左侧相邻（标签格）追加红色 *（既有规范 风格 * 在标签后）
    const reqLabels = new Set<string>();
    Object.entries(localGrid).forEach(([rk, rowData]) => {
      const r = parseInt(rk, 10);
      Object.entries(rowData || {}).forEach(([ck, c]) => {
        const col = parseInt(ck, 10);
        const meta = (c as CellDataItem).fieldMeta;
        const np = typeof nodePermission === 'function' ? nodePermission(meta?.fieldName || meta?.fieldLabel || '', scope) : undefined;
    const isReq = meta && meta.cellType === 'field' && (meta.fieldAttr === 3 || meta.required || !!np?.required);
        if (isReq) {
          const left = localGrid[r]?.[col - 1];
          if (left && left.fieldMeta?.cellType === 'label') reqLabels.add(`${r}_${col - 1}`);
        }
      });
    });

    // 列宽 / 行高
    const columnData = sheet.columnData || {};
    const rowDataMap = sheet.rowData || {};
    const cw: (number | undefined)[] = [];
    const rh: (number | undefined)[] = [];
    for (let c = c0; c <= c1; c++) {
      const w = columnData[String(c)]?.w;
      const fallback = EXCEL_PREVIEW_TOKENS.columnWidth.byIndex[c] ?? EXCEL_PREVIEW_TOKENS.columnWidth.default;
      cw.push(w && w > 0 ? w : fallback);
    }
    for (let r = r0; r <= r1; r++) {
      const h = rowDataMap[String(r)]?.h;
      rh.push(h && h > 0 ? h : undefined);
    }

    return {
      grid: localGrid,
      rowCount: r1 - r0 + 1,
      colCount: c1 - c0 + 1,
      startRow: r0,
      startCol: c0,
      covered: cov,
      mergeMap: mMap,
      requiredLabels: reqLabels,
      colWidths: cw,
      rowHeights: rh,
    };
    // 依赖 effectiveSheet（而非 sheet）：切换标签页 / 表单值变化导致公式重算时，网格模型必须重建，
    // 否则「标签头选中态变了、表格内容还是上一页」。
  }, [effectiveSheet]);

  if (model.rowCount <= 0 || model.colCount <= 0) {
    return (
      <div style={{ textAlign: 'center', padding: 40 }}>
        <Text type="secondary">工作表 "{sheet.name}" 暂无数据</Text>
      </div>
    );
  }

  // ── 以 <table> 还原 Excel 网格布局（行列 + 合并单元格）──
  // 主表按真实列宽合计还原；明细表内嵌表格按容器自适应，列宽压到每列 72px 仍放不下时才滚动。
  const tableWidth = model.colWidths.reduce(
    (a: number, w: any) => a + (Number(w) || EXCEL_PREVIEW_TOKENS.columnWidth.default),
    0,
  );
  const adaptiveMinWidth = Math.min(tableWidth, model.colCount * 72);
  // 整表背景图（按ss.backgroundImage）：铺在表格容器上；
  // table 背景需透明才能透出，单元格自带 s.bg 的背景色仍按 Excel 语义盖在其上。
  const sheetBg = String(sheet.backgroundImage || '').trim();
  const tableStyle: React.CSSProperties = {
    borderCollapse: 'collapse',
    ...(adaptiveWidth
      ? { width: '100%', maxWidth: 'none', minWidth: adaptiveMinWidth }
      : { width: tableWidth, maxWidth: '100%', minWidth: tableWidth }),
    tableLayout: 'fixed',
    background: sheetBg ? 'transparent' : EXCEL_PREVIEW_TOKENS.surface.page,
    margin: '0 auto',
  };
  return (
    <div
      style={{
        background: EXCEL_PREVIEW_TOKENS.surface.page,
        ...(sheetBg
          ? {
              backgroundImage: `url("${sheetBg}")`,
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'center',
              backgroundSize: 'contain',
            }
          : {}),
        border: EXCEL_PREVIEW_TOKENS.border.card,
        borderRadius: EXCEL_PREVIEW_TOKENS.radius.card,
        overflowX: 'auto',
        overflowY: 'hidden',
        WebkitOverflowScrolling: 'touch',
      }}
    >
      <table
        className="excelMainTable"
        style={tableStyle}
      >
        <colgroup>
          {model.colWidths.map((w, i) => {
            const cw = Number(w) || EXCEL_PREVIEW_TOKENS.columnWidth.default;
            const width = adaptiveWidth && tableWidth > 0
              ? `${(cw / tableWidth) * 100}%`
              : `${cw}px`;
            return <col key={i} style={{ width }} />;
          })}
        </colgroup>
        <tbody>
          {Array.from({ length: model.rowCount }, (_, ri) => model.startRow + ri)
            .filter((r) => tabRow == null || r === tabRow || !!model.grid[r])
            .map((r, ri) => {
            // 页签行整行独占：页签条 + 当前页签内容纵向排版，同行其它格子跳过，
            // 避免页签条与「经办分部/经办部门」等字段挤在同一行。
            const isTabRow = tabRow != null && r === tabRow;
            return (
              <tr key={r} style={{ height: isTabRow ? undefined : (sheet.rowData?.[String(r)]?.h ? `${sheet.rowData[String(r)].h}px` : undefined) }}>
                {Array.from({ length: model.colCount }).map((_, ci) => {
                  const c = model.startCol + ci;
                  // 页签行只渲染整行 td 一次，其余列跳过
                  if (isTabRow && c !== (tabCol ?? model.startCol)) return null;
                  const key = `${r}_${c}`;
                  if (model.covered.has(key)) return null; // 被合并单元格覆盖，跳过
                  const merge = model.mergeMap.get(key);
                  const cell = model.grid[r]?.[c];

                  // 页签元素格：只替换这一个单元格，同行其它标签/字段继续按正常网格渲染。
                  if (isTabRow && c === (tabCol ?? model.startCol)) {
                    return (
                      <td
                        key={c}
                        colSpan={model.colCount}
                        style={{
                          ...cellBorderToCss(cell?.s?.bd, showGridlines),
                          padding: 0,
                          verticalAlign: 'top',
                          overflow: 'visible',
                          whiteSpace: 'normal',
                        }}
                      >
                        <TabHeader
                          tabCfg={tabCfg}
                          group={tabGroup}
                          activeTab={activeTab}
                          onChange={setActiveTab}
                        />
                        <div style={{ width: '100%', overflowX: 'auto', overflowY: 'hidden' }}>
                            {tabGroup && (
                              activeTabLayout ? (
                                <TabContentBlock
                                  layout={activeTabLayout}
                                  tabId={tabGroup.tabs[Math.max(0, Math.min(activeTab, tabGroup.tabs.length - 1))]?.id || ''}
                                  formValues={formValues}
                                  errors={errors}
                                  onFieldChange={onFieldChange}
                                  readOnly={readOnly}
                                  nodePermission={nodePermission}
                                  instanceId={instanceId}
                                  defId={defId}
                                  showGridlines={showGridlines}
                                  adaptiveWidth
                                  tabTables={tabTables}
                                  tabDetailTables={tabDetailTables}
                                  formulaFieldValueResolver={formulaFieldValueResolver}
                                  formulaFieldValueResolverForPrefix={formulaFieldValueResolverForPrefix}
                                  detailRowCounts={detailRowCounts}
                                  onAddDetailRow={onAddDetailRow}
                                  onCopyDetailRow={onCopyDetailRow}
                                  onDeleteDetailRow={onDeleteDetailRow}
                                  detailSelectedRows={detailSelectedRows}
                                  onToggleDetailRow={onToggleDetailRow}
                                  onToggleAllDetailRows={onToggleAllDetailRows}
                                  onDeleteSelectedDetailRows={onDeleteSelectedDetailRows}
                                />
                              ) : (
                                <div
                                  style={{
                                    padding: `${EXCEL_PREVIEW_TOKENS.space.md}px ${EXCEL_PREVIEW_TOKENS.space.lg}px`,
                                    color: EXCEL_PREVIEW_TOKENS.color.label,
                                    fontSize: EXCEL_PREVIEW_TOKENS.font.label,
                                  }}
                                >
                                  该标签页暂无内容
                                </div>
                              )
                            )}
                        </div>
                      </td>
                    );
                  }

                  // 标记行：同一行可放多个明细表标记（最多 5 个），预览中横向并排渲染各明细表块
                  // （按一行多明细表；数据关联位置可见，明细表标题由 DetailBlock 统一控制）
                  const markerCols: number[] = [];
                  const rowCellsForMarkers = model.grid[r];
                  if (rowCellsForMarkers) {
                    for (const [ck, cc] of Object.entries(rowCellsForMarkers)) {
                      if ((cc as CellDataItem).fieldMeta?.cellType === 'detailTableMarker') markerCols.push(Number(ck));
                    }
                  }
                  const isMarkerRow = markerCols.length > 0;
                  if (isMarkerRow) {
                    // 仅在第一列位置渲染一个整行 td，内部用横向 flex 排列所有明细表块（超出 5 个可横向滚动）
                    if (c !== markerCols[0]) return null;
                    return (
                      <td
                        key={c}
                        colSpan={model.colCount}
                        style={{ border: 'none', padding: 0, background: 'transparent', verticalAlign: 'top' }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'nowrap', gap: 12, overflowX: 'auto', padding: '4px 0' }}>
                          {markerCols.map((mc) => {
                            const markerMeta = (rowCellsForMarkers[mc] as CellDataItem)?.fieldMeta;
                            const dtIdx = Number(markerMeta?.detailTable);
                            const dtLayout = inlineDetailTables?.[dtIdx];
                            if (!dtLayout) return null;
                            return (
                              <div key={mc} style={{ flex: '1 1 0', minWidth: 320 }}>
                                <DetailBlock
                                  layout={dtLayout}
                                  prefix={`${keyPrefix || ''}dt${dtIdx}__`}
                                  rowCount={detailRowCounts?.[dtIdx] ?? 1}
                                  formValues={formValues}
                                  errors={errors}
                                  onFieldChange={onFieldChange}
                                  readOnly={!!readOnly}
                                  nodePermission={nodePermission}
                                  onAddRow={() => onAddDetailRow?.(dtIdx)}
                                  onCopyRow={(n) => onCopyDetailRow?.(dtIdx, n)}
                                  onDeleteRow={(n) => onDeleteDetailRow?.(dtIdx, n)}
                                  selectedRows={detailSelectedRows?.[dtIdx] ?? []}
                                  onToggleSelect={(n, checked) => onToggleDetailRow?.(dtIdx, n, checked)}
                                  onToggleSelectAll={(checked) => onToggleAllDetailRows?.(dtIdx, checked)}
                                  onDeleteSelected={() => onDeleteSelectedDetailRows?.(dtIdx)}
                                  instanceId={instanceId}
                                  defId={defId}
                                  showGridlines={showGridlines}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    );
                  }
                  const isLabel = cell?.fieldMeta?.cellType === 'label';
                  const isField = cell?.fieldMeta?.cellType === 'field';
                  const cellAttr = isField ? cell?.fieldMeta?.fieldAttr : undefined;
                  const isBig = !!merge && (merge.colSpan > 1 || merge.rowSpan > 1);
                  // 文本按：标签右按（贴近字段）；跨列静态文本居中（标题/分组）；其余左按
                  let align: 'left' | 'right' | 'center' = 'left';
                  if (isLabel) align = 'right';
                  else if (!isField && isBig) align = 'center';

                  // 字段属性只影响文字颜色，不再为只读/必填整格铺底色。
                  const excelCellCss = previewCellCss(cell, isField || isLabel);
                  // 模板标签底色不是用户手工配色，预览时统一跟随主题变量
                  if (isLabel && isTemplateLabelBackground(excelCellCss.background) && shouldUseThemeLabelBg()) {
                    excelCellCss.background = 'var(--th-fill-quaternary, #fafafa)';
                  }
                  let tdColor = excelCellCss.color || FIELD_COLOR.value;
                  if (cellAttr === 1 && excelCellCss.color === undefined) tdColor = FIELD_COLOR.readOnlyText;
                  else if (cellAttr === 0 && excelCellCss.color === undefined) tdColor = FIELD_COLOR.placeholder;

                  return (
                    <td
                      key={c}
                      rowSpan={merge?.rowSpan}
                      colSpan={merge?.colSpan}
                      style={{
                        ...cellBorderToCss(cell?.s?.bd, showGridlines),
                        padding: `${EXCEL_PREVIEW_TOKENS.space.xs}px ${EXCEL_PREVIEW_TOKENS.space.sm}px`,
                        verticalAlign: 'middle',
                        textAlign: align,
                        fontSize: EXCEL_PREVIEW_TOKENS.font.body,
                        ...excelCellCss,
                        // 与画布一致：未显式开启自动换行时保持单行，避免标签列被拆成多行。
                        ...(cell?.s?.tb ? {} : { whiteSpace: 'nowrap' as const }),
                        color: tdColor,
                        overflow: 'hidden',
                      }}
                    >
                      {cell
                        ?                           renderCellNode(
                            cell,
                            keyPrefix ? `${keyPrefix}${cellKey(sheet.id, r, c)}` : cellKey(sheet.id, r, c),
                            sheet.id,
                            formValues,
                            errors,
                            onFieldChange,
                            readOnly as boolean,
                            model.requiredLabels.has(key),
                            domIdMap,
                            nodePermission,
                            scope,
                            'desktop',
                            instanceId,
                            defId,
                            handleFormulaTrigger,
                            r,
                            c,
                          )
                        : ' '}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

// ──────────────────────────────────────────────
// 页签内容区（按etables[tab_N]）
//   既有规范：每个标签页是一张**独立表**，与主表同级存放在 etables；
//   本项目落在 layout.tabTables[tabId]，此处按当前页签渲染该独立表。
//   值的命名空间用 tabId 前缀隔离（与明细表 dt{idx}__ 同思路），
//   页签内字段名沿用主表字段（既有规范 语义：页签复用主表字段，不新建业务字段）。
// ──────────────────────────────────────────────
const TabContentBlock: React.FC<{
  layout: any;
  tabId: string;
  formValues: Record<string, any>;
  errors: Record<string, boolean>;
  onFieldChange: (k: string, v: any) => void;
  readOnly?: boolean;
  nodePermission?: NodePermissionResolver;
  instanceId?: any;
  defId?: any;
  showGridlines?: boolean;
  adaptiveWidth?: boolean;
  /** 该页签自己的明细表子画布布局 */
  tabDetailTables?: Record<string, Record<number, any>>;
  formulaFieldValueResolver?: FormulaFieldValueResolver;
  formulaFieldValueResolverForPrefix?: (prefix: string) => FormulaFieldValueResolver;
  detailRowCounts?: Record<number, number>;
  onAddDetailRow?: (idx: number) => void;
  onCopyDetailRow?: (idx: number, rowIdx: number) => void;
  onDeleteDetailRow?: (idx: number, rowIdx: number) => void;
  detailSelectedRows?: Record<number, number[]>;
  onToggleDetailRow?: (idx: number, rowIdx: number, checked: boolean) => void;
  onToggleAllDetailRows?: (idx: number, checked: boolean) => void;
  onDeleteSelectedDetailRows?: (idx: number) => void;
  tabTables?: Record<string, any>;
}> = ({
  layout, tabId, formValues, errors, onFieldChange, readOnly, nodePermission, instanceId, defId,
  showGridlines, tabDetailTables, formulaFieldValueResolver, formulaFieldValueResolverForPrefix,
  detailRowCounts, onAddDetailRow, onCopyDetailRow, onDeleteDetailRow,
  detailSelectedRows, onToggleDetailRow, onToggleAllDetailRows, onDeleteSelectedDetailRows, tabTables,
}) => {
  const sheets = extractSheets(layout);
  if (!sheets.length) {
    return (
      <div style={{ padding: '12px 16px', color: EXCEL_PREVIEW_TOKENS.color.label, fontSize: 12 }}>
        该标签页尚未配置内容（设计器中双击标签页单元格 → 新增标签页并编辑内容）
      </div>
    );
  }
  const prefix = `${tabId}__`;
  return (
    <>
      {sheets.map((sheet: any, i: number) => (
        <SheetPreviewForm
          key={sheet.id || i}
          sheet={sheet}
          formValues={formValues}
          errors={errors}
          onFieldChange={onFieldChange}
          readOnly={readOnly}
          nodePermission={nodePermission}
          keyPrefix={prefix}
          showGridlines={showGridlines}
          instanceId={instanceId}
          defId={defId}
          // 页签内容里的明细表标记使用「本页签」的明细布局，不与主表共享
          tabTables={tabTables}
          inlineDetailTables={tabDetailTables?.[tabId] || {}}
          allDetailTables={tabDetailTables?.[tabId] || {}}
          formulaFieldValueResolver={formulaFieldValueResolver}
          formulaFieldValueResolverForPrefix={formulaFieldValueResolverForPrefix}
          detailRowCounts={detailRowCounts}
          onAddDetailRow={onAddDetailRow}
          onCopyDetailRow={onCopyDetailRow}
          onDeleteDetailRow={onDeleteDetailRow}
          detailSelectedRows={detailSelectedRows}
          onToggleDetailRow={onToggleDetailRow}
          onToggleAllDetailRows={onToggleAllDetailRows}
          onDeleteSelectedDetailRows={onDeleteSelectedDetailRows}
        />
      ))}
    </>
  );
};

// ──────────────────────────────────────────────
// 手机端渲染：把 sheet 列表化为「标签 + 控件」纵向行；明细表标记 → 明细表卡片（支持多行）。
// 复用 renderCellNode 与同一套值 key（${keyPrefix}${cellKey(sheetId,r,c)}）→ 与 PC 模式共享 formValues。
// ──────────────────────────────────────────────
const MobileSheetForm: React.FC<{
  sheet: SheetLayoutData;
  formValues: Record<string, any>;
  errors: Record<string, boolean>;
  onFieldChange: (k: string, v: any) => void;
  readOnly?: boolean;
  /** 表单值 key 前缀：主表空、明细表行 `dt{idx}__r{n}__` */
  keyPrefix?: string;
  /** 内联明细表布局（仅主表传入），用于渲染标记格对应的明细表卡片 */
  inlineDetailTables?: Record<number, any>;
  /** 全部明细表布局（含无标记明细表），供公式跨表定位使用 */
  allDetailTables?: Record<number, any>;
  /** 带作用域的字段值解析器（main::field / dt1::field） */
  formulaFieldValueResolver?: FormulaFieldValueResolver;
  /** 按 keyPrefix 生成行级解析器（dt{idx}__r{n}__ → 对应明细行） */
  formulaFieldValueResolverForPrefix?: (prefix: string) => FormulaFieldValueResolver;
  /** 各明细表当前行数 */
  detailRowCounts?: Record<number, number>;
  onAddDetailRow?: (idx: number) => void;
  onCopyDetailRow?: (idx: number, rowIdx: number) => void;
  onDeleteDetailRow?: (idx: number, rowIdx: number) => void;
  /** 各明细表已选中的行（批量删除） */
  detailSelectedRows?: Record<number, number[]>;
  onToggleDetailRow?: (idx: number, rowIdx: number, checked: boolean) => void;
  onToggleAllDetailRows?: (idx: number, checked: boolean) => void;
  onDeleteSelectedDetailRows?: (idx: number) => void;
  /** 节点权限解析器（预览态用于判断字段必填等），由上层 ExcelPreview 透传 */
  nodePermission?: NodePermissionResolver;
  /** 流程实例ID（正文字段首次初始化依赖） */
  instanceId?: any;
  /** 流程定义ID */
  defId?: any;
  /** 页签容器内容表（既有规范 etables.tab_N → layout.tabTables[tabId]） */
  tabTables?: Record<string, any>;
  /** 每个页签自己的明细表布局 */
  tabDetailTables?: Record<string, Record<number, any>>;
  showGridlines?: boolean;
}> = ({
  sheet,
  formValues,
  errors,
  onFieldChange,
  readOnly,
  keyPrefix,
  inlineDetailTables,
  allDetailTables,
  formulaFieldValueResolver,
  formulaFieldValueResolverForPrefix,
  detailRowCounts,
  onAddDetailRow,
  onCopyDetailRow,
  onDeleteDetailRow,
  detailSelectedRows,
  onToggleDetailRow,
  onToggleAllDetailRows,
  onDeleteSelectedDetailRows,
  nodePermission,
  instanceId,
  defId,
  tabTables,
  tabDetailTables,
  showGridlines,
}) => {
  // 自定义函数（workflow_formula）：供触发动作求值使用
  const customFns = useCustomFunctionContext();
  const detailTablesForFormula = allDetailTables || inlineDetailTables;
  // 明细行画布必须用本行值解析 dt{idx}::field，不能固定取 r0
  const rowFormulaFieldValueResolver = useMemo(
    () => formulaFieldValueResolverForPrefix?.(keyPrefix || '') || formulaFieldValueResolver,
    [formulaFieldValueResolverForPrefix, keyPrefix, formulaFieldValueResolver],
  );
  // 触发字段变化检测（手机端与 PC 端口径一致）
  const prevFormulaValuesRef = useRef<Record<string, any> | null>(null);
  // 手机端列表同样按当前标签页过滤，避免「PC 切页生效、手机端仍显示全部行」
  // （与 PC 端共用 useTabbedSheet：此前此处引用了未定义的 effectiveSheet，编译不通过）
  const { tabCfg, tabGroup, tabRow, activeTab, setActiveTab, effectiveSheet, activeTabLayout } = useTabbedSheet(
    sheet,
    formValues,
    keyPrefix,
    tabTables,
    rowFormulaFieldValueResolver,
  );
  const items = useMemo(() => extractMobileItems(effectiveSheet), [effectiveSheet]);
  // 公式格「触发动作」（与 PC 端同口径）：立即算一次并写入目标字段
  const handleFormulaTrigger = useCallback(
    (cell: CellDataItem, row: number, col: number) => {
      const cfg = getFormulaConfig(cell);
      const dests = getFormulaDestRefs(cfg);
      if (!dests.length) return;
      const result = evaluateFormulaCell(
        (sheet.cellData || {}) as any,
        sheet.id || 'sheet1',
        row,
        col,
        formValues,
        keyPrefix || '',
        customFns,
        rowFormulaFieldValueResolver,
      );
      if (result === undefined || result === null) return;
      dests.forEach((dest) => {
        const targetKey = findFormulaTargetKey(dest, sheet, keyPrefix || '', detailTablesForFormula, tabTables);
        if (targetKey) onFieldChange(targetKey, result);
      });
    },
    [sheet, formValues, keyPrefix, onFieldChange, customFns, detailTablesForFormula, tabTables, rowFormulaFieldValueResolver],
  );

  // 手机端同样把公式结果实时回写到目标字段（口径与 PC 端 SheetPreviewForm 一致）
  useEffect(() => {
    const sheetId = sheet.id || 'sheet1';
    const cellData = (sheet.cellData || {}) as Record<string, Record<string, CellDataItem>>;
    const resolved = resolveSheetFormulas(cellData, sheetId, formValues, keyPrefix || '', customFns, rowFormulaFieldValueResolver);
    const coordByField = new Map<string, string>();
    Object.entries(cellData).forEach(([rk, row]) => {
      Object.entries(row || {}).forEach(([ck, c]) => {
        const fn = (c as any)?.fieldMeta?.fieldName;
        if (fn && ((c as any)?.fieldMeta?.cellType === 'field' || !coordByField.has(String(fn)))) {
          coordByField.set(String(fn), `${rk}_${ck}`);
        }
      });
    });
    const cellGetter: CellGetter = (rr, cc) => {
      const fv = formValues?.[`${keyPrefix || ''}${cellKey(sheetId, rr, cc)}`];
      if (fv !== undefined && fv !== null && fv !== '') return fv;
      return (resolved as any)?.[String(rr)]?.[String(cc)]?.v ?? 0;
    };
    const fieldGetter: FieldGetter = (name) => {
      const scoped = rowFormulaFieldValueResolver?.(name);
      if (scoped !== undefined && scoped !== null && scoped !== '') return scoped;
      const direct = formValues?.[name];
      if (direct !== undefined && direct !== null && direct !== '') return direct;
      const { name: plainName } = parseFormulaFieldRef(name);
      const coord = coordByField.get(plainName) || coordByField.get(String(name));
      if (coord) {
        const [rk, ck] = coord.split('_');
        return cellGetter(Number(rk), Number(ck));
      }
      return 0;
    };
    const prev = prevFormulaValuesRef.current;
    const shouldEvaluate = (cfg: FormulaConfig): boolean => {
      // 首次载入必算；未配置触发字段（或「值改变」）等价于任意字段变化都重算，
      // 与公式弹框「触发动作：值改变/载入时」口径一致，不能冻结首次值导致公式不生效。
      if (!prev) return true;
      const names = getFormulaTriggerRefs(cfg);
      const trigger = String((cfg as any).trigger || '').trim();
      if (!names.length && trigger && trigger !== 'change') return false;
      if (!names.length) return true;
      const keys = collectTriggerValueKeys(names, sheet, keyPrefix || '', detailTablesForFormula, tabTables, detailRowCounts);
      return keys.some((k) => !Object.is(prev[k], formValues[k]));
    };
    const updates: Record<string, any> = {};
    const isMainCanvas = !keyPrefix;
    Object.entries(cellData).forEach(([rk, row]) => {
      Object.entries(row || {}).forEach(([ck, cell]) => {
        const list = getFormulaConfigs(cell);
        if (!list.length) return;
        list.forEach((cfg) => {
          const dests = getFormulaDestRefs(cfg);
          if (!dests.length) return;
          if (cfg.trigger && cfg.trigger !== 'change') return;
          if (!shouldEvaluate(cfg)) return;
          const expr = String(cfg.expr || (cell as any).f || (cell as any).v || '').trim();
          if (!expr) return;
          const scopes = formulaDetailScopes(cfg, expr);
          // 主表画布上的公式按涉及到的明细表行数逐行求值；明细行画布只算当前行
          const maxRow = isMainCanvas && scopes.length
            ? Math.max(...scopes.map((s) => detailRowCounts?.[Number(s.slice(2))] ?? 1))
            : 1;
          const primaryScope = scopes[0];
          for (let n = 0; n < maxRow; n++) {
            const rowResolver = n === 0 && !primaryScope
              ? rowFormulaFieldValueResolver
              : (primaryScope
                ? formulaFieldValueResolverForPrefix?.(`${primaryScope}__r${n}__`)
                : rowFormulaFieldValueResolver) || rowFormulaFieldValueResolver;
            const rowFieldGetter: FieldGetter = (name) => {
              const scoped = rowResolver?.(name);
              if (scoped !== undefined && scoped !== null && scoped !== '') return scoped;
              // 明细行没有值时不能再回退到 r0，否则所有行都会算成第一行
              const { scope } = parseFormulaFieldRef(name);
              if (scope && /^dt\d+$/.test(scope)) return 0;
              return fieldGetter(name);
            };
            let result: any;
            try {
              result = evaluateFormula(expr, cellGetter, rowFieldGetter, customFns);
              if (!keyPrefix && expr.includes('eeramt')) {
              }
            }
            catch { continue; }
            if (result === undefined || result === null) continue;
            dests.forEach((dest) => {
              const { scope: destScope } = parseFormulaFieldRef(dest);
              const isDetailDest = !!destScope && /^dt\d+$/.test(destScope);
              // 主表目标只读首行结果；明细目标逐行写入
              if (isMainCanvas && !isDetailDest && n > 0) return;
              const key = findFormulaTargetKey(
                dest, sheet, keyPrefix || '', detailTablesForFormula, tabTables,
                isDetailDest ? n : undefined,
              );
              if (key) updates[key] = result;
            });
          }
        });
      });
    });
    prevFormulaValuesRef.current = { ...formValues, ...updates };
    Object.entries(updates).forEach(([key, value]) => {
      if (!Object.is(formValues[key], value)) onFieldChange(key, value);
    });
  }, [sheet, formValues, keyPrefix, customFns, onFieldChange, detailTablesForFormula, tabTables, detailRowCounts, rowFormulaFieldValueResolver, formulaFieldValueResolverForPrefix]);

  // 字段 / 表头 DOM id 映射（手机端同样按作用域 + 类型 + 字段名生成唯一 id）
  const domIdMap = useMemo(() => buildDomIdMap(sheet, keyPrefix), [sheet, keyPrefix]);
  // 节点权限 scope（B5 行级）：由 keyPrefix 推导
  const scope = scopeFromPrefix(keyPrefix);
  if (items.length === 0) return null;
  return (
    <div
      style={{
        background: EXCEL_PREVIEW_TOKENS.surface.page,
        border: EXCEL_PREVIEW_TOKENS.border.card,
        borderRadius: EXCEL_PREVIEW_TOKENS.radius.card,
        boxShadow: EXCEL_PREVIEW_TOKENS.shadow.card,
        overflow: 'hidden',
      }}
    >
      {items.map((item, i) => {
        // 标签页元素：在「单元格原位」渲染标签头（满宽一行），而不是跑到列表顶栏外
        if (item.kind === 'element' && item.cell?.fieldMeta?.elementType === 'tab') {
          return (
            <div key={`tab-${i}`} style={{ borderBottom: EXCEL_PREVIEW_TOKENS.border.divider }}>
              <TabHeader
                tabCfg={tabCfg}
                group={tabGroup}
                activeTab={activeTab}
                onChange={setActiveTab}
                mobile
              />
              {/* 既有规范 方案：页签内容是独立 Excel 布局 */}
              {tabGroup && activeTabLayout && (
                <div style={{ borderTop: EXCEL_PREVIEW_TOKENS.border.divider }}>
                  <TabContentBlock
                    layout={activeTabLayout}
                    tabId={tabGroup.tabs[Math.max(0, Math.min(activeTab, tabGroup.tabs.length - 1))]?.id || ''}
                    formValues={formValues}
                    errors={errors}
                    onFieldChange={onFieldChange}
                    readOnly={readOnly}
                    nodePermission={nodePermission}
                    instanceId={instanceId}
                    defId={defId}
                    showGridlines={showGridlines}
                    tabTables={tabTables}
                    tabDetailTables={tabDetailTables}
                    formulaFieldValueResolver={formulaFieldValueResolver}
                    formulaFieldValueResolverForPrefix={formulaFieldValueResolverForPrefix}
                    detailRowCounts={detailRowCounts}
                    onAddDetailRow={onAddDetailRow}
                    onCopyDetailRow={onCopyDetailRow}
                    onDeleteDetailRow={onDeleteDetailRow}
                    detailSelectedRows={detailSelectedRows}
                    onToggleDetailRow={onToggleDetailRow}
                    onToggleAllDetailRows={onToggleAllDetailRows}
                    onDeleteSelectedDetailRows={onDeleteSelectedDetailRows}
                  />
                </div>
              )}
            </div>
          );
        }
        // 分区标题：无字段的静态/合并文本（如"基本信息"）
        if (item.kind === 'title') {
          // 标题沿用 Excel 单元格样式（字体/字号/颜色/背景），与 PC 端 <td> 一致
          const tc = cellStyleToCss(item.cellStyle);
          return (
            <div
              key={`t-${i}`}
              style={{
                padding: `${EXCEL_PREVIEW_TOKENS.space.md}px ${EXCEL_PREVIEW_TOKENS.space.md}px`,
                background: (tc.background as string) || EXCEL_PREVIEW_TOKENS.surface.subtle,
                borderBottom: `1px solid ${(tc.borderColor as string) || EXCEL_PREVIEW_TOKENS.color.sectionBorder}`,
                fontWeight: (tc.fontWeight as any) || 600,
                fontSize: (tc.fontSize as any) || EXCEL_PREVIEW_TOKENS.font.section,
                color: (tc.color as string) || EXCEL_PREVIEW_TOKENS.color.value,
                fontFamily: tc.fontFamily as any,
              }}
            >
              {item.text}
            </div>
          );
        }
        // 明细表标记 → 明细表卡片（多行 + 增删复制）
        if (item.kind === 'detail') {
          const dtLayout = inlineDetailTables?.[item.idx];
          if (!dtLayout) return null;
          return (
            <div
              key={`d-${i}`}
              style={{ padding: EXCEL_PREVIEW_TOKENS.space.sm, background: EXCEL_PREVIEW_TOKENS.surface.subtle }}
            >
              <DetailBlock
                layout={dtLayout}
                prefix={`${keyPrefix || ''}dt${item.idx}__`}
                mobile
                rowCount={detailRowCounts?.[item.idx] ?? 1}
                formValues={formValues}
                errors={errors}
                onFieldChange={onFieldChange}
                readOnly={readOnly}
                nodePermission={nodePermission}
                onAddRow={() => onAddDetailRow?.(item.idx)}
                onCopyRow={(n) => onCopyDetailRow?.(item.idx, n)}
                onDeleteRow={(n) => onDeleteDetailRow?.(item.idx, n)}
                selectedRows={detailSelectedRows?.[item.idx] ?? []}
                onToggleSelect={(n, checked) => onToggleDetailRow?.(item.idx, n, checked)}
                onToggleSelectAll={(checked) => onToggleAllDetailRows?.(item.idx, checked)}
                onDeleteSelected={() => onDeleteSelectedDetailRows?.(item.idx)}
                instanceId={instanceId}
                defId={defId}
                showGridlines={showGridlines}
              />
            </div>
          );
        }
        // 元素行（图片 / 链接 / Iframe …）：满宽渲染，无标签列
        if (item.kind === 'element') {
          const key = `${keyPrefix ?? ''}${cellKey(sheet.id, item.row, item.col)}`;
          return (
            <div
              key={`e-${i}`}
              style={{
                padding: `${EXCEL_PREVIEW_TOKENS.space.md}px ${EXCEL_PREVIEW_TOKENS.space.md}px`,
                borderBottom: EXCEL_PREVIEW_TOKENS.border.divider,
              }}
            >
              {renderCellNode(item.cell, key, sheet.id, formValues, errors, onFieldChange, !!readOnly, false, undefined, domIdMap, nodePermission, scope, 'mobile', instanceId, defId, handleFormulaTrigger, item.row, item.col)}
            </div>
          );
        }
        // 字段行：严格按 Univer 画布中实际放置的标签格渲染；没有标签格时控件满宽
        const key = `${keyPrefix ?? ''}${cellKey(sheet.id, item.row, item.col)}`;
        // 标签沿用 Excel 标签格样式（字体/字号/颜色/加粗），与 PC 端 <td> 一致
        const labelCss = previewCellCss(item.labelCell, true);
        if (isTemplateLabelBackground(labelCss.background) && shouldUseThemeLabelBg()) {
          labelCss.background = 'var(--th-fill-quaternary, #fafafa)';
        }
        // 表头（字段名）也要能被代码块访问：用可见文字生成同规则 id
        const lbIds = item.label
          ? buildFieldDomIds(
            { fieldName: '', fieldLabel: item.label, cellType: 'label' } as any,
            key,
          )
          : null;
        const labelProps = lbIds ? { id: lbIds.id, ...domDataProps(lbIds) } : {};
        return (
          <div
            key={`f-${i}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              // 自适应：标签与控件始终同一行，靠弹性收缩适配窄屏（不再折成两行）。
              // 控件 flex-basis 为 0 + minWidth:0，标签用 min/max 限制，极窄屏才挤压文字。
              flexWrap: 'nowrap',
              gap: 8,
              rowGap: EXCEL_PREVIEW_TOKENS.space.sm,
              padding: MOBILE_FIELD_TOKENS.rowPadding,
              borderBottom: EXCEL_PREVIEW_TOKENS.border.divider,
            }}
          >
            {item.label && (
              <div
                {...labelProps}
                style={{
                  // 自适应宽度：默认 32%，窄屏最小 56px（不折行）、最长 40%
                  flex: '0 1 auto',
                  flexBasis: MOBILE_FIELD_TOKENS.labelFlex,
                  minWidth: 56,
                  maxWidth: '40%',
                  color: (labelCss.color as string) || FIELD_COLOR.label,
                  background: labelCss.background as any,
                  fontSize: (labelCss.fontSize as any) || MOBILE_FIELD_TOKENS.labelFontSize,
                  fontWeight: labelCss.fontWeight as any,
                  fontFamily: labelCss.fontFamily as any,
                  fontStyle: labelCss.fontStyle as any,
                  textDecoration: labelCss.textDecoration as any,
                  textAlign: labelCss.textAlign as any,
                  display: 'flex',
                  alignItems: 'center',
                  minHeight: MOBILE_FIELD_TOKENS.controlMinHeight,
                  lineHeight: '20px',
                  paddingRight: 8,
                  wordBreak: 'break-word',
                }}
              >
                {item.label}
                {item.required && <span style={{ color: FIELD_COLOR.required, marginLeft: 2 }}>*</span>}
              </div>
            )}
            <div style={{ flex: item.label ? '1 1 0' : '1 1 100%', minWidth: 0 }}>
              {renderCellNode(item.cell, key, sheet.id, formValues, errors, onFieldChange, !!readOnly, false, domIdMap, nodePermission, scope, 'mobile', instanceId, defId, handleFormulaTrigger, item.row, item.col)}
            </div>
          </div>
        );
      })}
    </div>
  );
};

// 明细表嵌套块：渲染单个明细表子画布布局，支持多行。
// 行操作按detailOperate（parseLayout_wev8.js）：
//   addRow → 末尾追加空行；delRow → 删除并重排行号；copyRow → 先 addRow 再把源行值赋到新行。
// 主表标记格内联嵌套、主表底部兜底（孤儿明细表）共用；mobile=true 时行内按手机端列表化渲染。
const DetailBlock: React.FC<{
  layout: any;
  prefix: string;
  /** 手机端：行内按列表化渲染；PC 端：行内按 Excel 网格渲染 */
  mobile?: boolean;
  /** 当前明细表行数（>=1） */
  rowCount: number;
  formValues: Record<string, any>;
  errors: Record<string, boolean>;
  onFieldChange: (k: string, v: any) => void;
  readOnly?: boolean;
  /** 节点字段权限解析器（审批态渲染包下发，detail 同主表按字段名解析） */
  nodePermission?: NodePermissionResolver;
  onAddRow: () => void;
  onImportExcel?: () => void;
  onCopyRow: (rowIdx: number) => void;
  onDeleteRow: (rowIdx: number) => void;
  /** 已选中的行号（批量删除，按check_mode_{groupid}） */
  selectedRows?: number[];
  onToggleSelect?: (rowIdx: number, checked: boolean) => void;
  onToggleSelectAll?: (checked: boolean) => void;
  onDeleteSelected?: () => void;
  /** 流程实例ID（正文字段首次初始化依赖；由上层逐级透传） */
  instanceId?: any;
  /** 流程定义ID */
  defId?: any;
  showGridlines?: boolean;
}> = ({
  layout,
  prefix,
  mobile,
  rowCount,
  formValues,
  errors,
  onFieldChange,
  readOnly,
  nodePermission,
  onAddRow,
  onImportExcel,
  onCopyRow,
  onDeleteRow,
  selectedRows,
  onToggleSelect,
  onToggleSelectAll,
  onDeleteSelected,
  instanceId,
  defId,
  showGridlines,
}) => {
  const dtSheets = extractSheets(layout);

  // 收集明细表内全部字段名，用于按节点权限判定整表是否只读
  const detailFieldNames = useMemo(() => {
    const names: string[] = [];
    dtSheets.forEach((sheet: any) => {
      const cd = sheet?.cellData || {};
      Object.values(cd).forEach((row: any) =>
        Object.values(row || {}).forEach((c: any) => {
          const fn = c?.fieldMeta?.fieldName;
          if (fn) names.push(fn);
        }),
      );
    });
    return names;
  }, [dtSheets]);

  // 只读节点 / 节点权限下该明细表全部字段只读或隐藏 → 禁用增删行
  const detailReadOnly = useMemo(() => {
    if (readOnly) return true;
    if (typeof nodePermission !== 'function' || detailFieldNames.length === 0) return false;
    return detailFieldNames.every((fn) => {
      const p = nodePermission(fn, scopeFromPrefix(prefix));
      if (!p) return false; // 无节点权限定义 → 按 fieldAttr 默认（可能为可编辑）
      return p.hidden === true || p.readonly === true;
    });
  }, [readOnly, nodePermission, detailFieldNames, prefix]);

  const selected = selectedRows ?? [];
  const allChecked = rowCount > 0 && selected.length === rowCount;
  const partChecked = selected.length > 0 && !allChecked;
  return (
    <div style={{ marginTop: EXCEL_PREVIEW_TOKENS.space.sm }}>
      {Array.from({ length: rowCount }).map((_, n) => {
        // 每行独立命名空间：dt{idx}__r{n}__{cellKey}
        const rowPrefix = `${prefix}r${n}__`;
        return (
          <div key={n} style={{ borderTop: n > 0 ? EXCEL_PREVIEW_TOKENS.border.divider : undefined }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: `${EXCEL_PREVIEW_TOKENS.space.sm - 2}px ${EXCEL_PREVIEW_TOKENS.space.md - 2}px`,
                background: EXCEL_PREVIEW_TOKENS.surface.subtle,
                borderBottom: EXCEL_PREVIEW_TOKENS.border.divider,
              }}
            >
              <Space size={EXCEL_PREVIEW_TOKENS.space.sm}>
                <Checkbox
                  checked={selected.includes(n)}
                  onChange={(e) => onToggleSelect?.(n, e.target.checked)}
                />
                <Text type="secondary" style={{ fontSize: EXCEL_PREVIEW_TOKENS.font.label }}>
                  第 {n + 1} 行
                </Text>
              </Space>
              <Space size={0}>
                <Button size="small" type="text" icon={<CopyOutlined />} onClick={() => onCopyRow(n)} disabled={detailReadOnly}>
                  复制
                </Button>
                <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onDeleteRow(n)} disabled={rowCount <= 1 || detailReadOnly}>
                  删除
                </Button>
              </Space>
            </div>
            <div style={{ padding: EXCEL_PREVIEW_TOKENS.space.sm }}>
              {dtSheets.length === 0 ? (
                <Text type="secondary">暂无布局</Text>
              ) : (
                dtSheets.map((sheet, i) =>
                  mobile ? (
                    <MobileSheetForm
                      key={sheet.id || i}
                      sheet={sheet}
                      formValues={formValues}
                      errors={errors}
                      onFieldChange={onFieldChange}
                      readOnly={readOnly}
                      nodePermission={nodePermission}
                      keyPrefix={rowPrefix}
                      instanceId={instanceId}
                      defId={defId}
                      showGridlines={showGridlines}
                    />
                  ) : (
                    <SheetPreviewForm
                      key={sheet.id || i}
                      sheet={sheet}
                      formValues={formValues}
                      errors={errors}
                      onFieldChange={onFieldChange}
                      readOnly={readOnly}
                      nodePermission={nodePermission}
                      keyPrefix={rowPrefix}
                      adaptiveWidth
                      showGridlines={showGridlines}
                      instanceId={instanceId}
                      defId={defId}
                    />
                  ),
                )
              )}
            </div>
          </div>
        );
      })}
      {/* 批量操作条：全选 + 删除选中（按check_all_record / delRowFun）+ 新增行 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: EXCEL_PREVIEW_TOKENS.space.sm,
          flexWrap: 'wrap',
          padding: `${EXCEL_PREVIEW_TOKENS.space.sm - 2}px ${EXCEL_PREVIEW_TOKENS.space.md - 2}px`,
          borderTop: EXCEL_PREVIEW_TOKENS.border.divider,
        }}
      >
        <Checkbox
          checked={allChecked}
          indeterminate={partChecked}
          onChange={(e) => onToggleSelectAll?.(e.target.checked)}
        >
          全选
        </Checkbox>
        <Space size={8}>
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            disabled={selected.length === 0 || detailReadOnly}
            onClick={() => onDeleteSelected?.()}
          >
            删除选中{selected.length > 0 ? `(${selected.length})` : ''}
          </Button>
          {onImportExcel && (
            <Button size="small" icon={<UploadOutlined />} onClick={onImportExcel} disabled={detailReadOnly}>
              Excel 导入
            </Button>
          )}
          <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={onAddRow} disabled={detailReadOnly}>
            新增行
          </Button>
        </Space>
      </div>
    </div>
  );
};

// ──────────────────────────────────────────────
// 主预览弹窗组件
// ──────────────────────────────────────────────

/** 节点字段权限（审批态渲染包下发，文档 §3.3 / §6.4）：以权限函数替代布尔 readOnly */
export type NodePerm = { readonly?: boolean; required?: boolean; hidden?: boolean };
/**
 * 节点字段权限解析器。
 *
 * <p>scope 取值（B5 行级）：{@code main} / {@code dt{idx}} / {@code dt{idx}_r{row}}。
 * 解析器须自行做**回退**：{@code dt{idx}_r{row}} → {@code dt{idx}} → {@code main}；
 * 均未命中时返回 {@code undefined}，由渲染端回退到 fieldAttr / 默认。</p>
 */
export type NodePermissionResolver = (
  fieldName: string,
  scope?: string,
) => NodePerm | undefined;

interface ExcelPreviewProps {
  /** 布局数据（来自 UniverExcelGrid.saveLayoutData()） */
  layoutData: WorkbookLayoutData | null;
  /** 是否显示预览弹窗 */
  open: boolean;
  /** 关闭回调 */
  onClose: () => void;
  /** 重新读取设计快照（独立预览页刷新用；审批态不传） */
  onRefresh?: () => void;
  /** 预览标题 */
  title?: string;
  /** 预览态只读：true 时所有字段控件禁用，对应 既有规范 显示/监控/打印布局（layouttype 0/3/4） */
  readOnly?: boolean;
  /** 审批节点 Key（审批态渲染时由调用方注入，仅用于 data-excelp-node 标记，便于按节点检索） */
  nodeId?: string;
  /** 流程实例ID（正文字段首次初始化依赖；发起态/办理态调用方注入） */
  instanceId?: any;
  /** 流程定义ID */
  defId?: any;
  /** 表单ID（workflow_bill.id；设计器预览 / 审批页可注入，供 Iframe $formId$ 等使用） */
  formId?: any;
  /** 待办任务ID（SpringBlade taskId；审批页可注入，供 Iframe $taskId$ 使用） */
  taskId?: any;
  /**
   * 节点字段权限解析器（替代布尔 readOnly）：按字段名返回该节点下的权限。
   * 优先级：节点权限 > fieldAttr > Excel 样式 > 默认（文档 §3.3-4）。
   * 返回 { readonly, required, hidden }；hidden 时字段连同标签一并隐藏。
   */
  nodePermission?: NodePermissionResolver;
  /**
   * 独立页面模式：true 时不套 Modal，直接全屏渲染表单内容。
   * 用于「新标签页预览」，按excelPreView 打开独立预览页的行为。
   */
  standalone?: boolean;
  /**
   * standalone 模式下隐藏自带头部（标题 + 视图模式/提交校验/打印/导出/关闭）。
   * 用于把表单内容「嵌套」进外层容器（如流程测试页的流程表单面板），
   * 由外层统一提供节点信息栏与操作按钮，避免出现两个头部。
   */
  hideHeader?: boolean;
  /**
   * 提交校验回调（替代仅弹 message）：前端必填矩阵校验完成后回调，由调用方决策后续行为
   * （如再调服务端 POST /form/validate 复核、提交审批等）。
   *
   * @param values 表单全部值（主表 + 各明细表，key 沿用 {sheetId}__{row}__{col} / dt{idx}__r{n}__...）
   * @param errors 必填未填的字段 key 集合（空对象表示通过）
   * @param valid  前端必填矩阵是否全部通过
   */
  onSubmit?: (values: Record<string, any>, errors: Record<string, boolean>, valid: boolean) => void;
  /**
   * 表单值变化回调（可编辑态使用）。审批/测试态需要「读取用户当前填写的值」时挂载它，
   * 无需点击内部提交按钮即可拿到最新 formValues（主表 + 各明细表全量）。
   * 用于流程测试页「手动测试」：提交时把用户改过的值作为流程变量下发引擎。
   */
  onValuesChange?: (values: Record<string, any>) => void;
  /**
   * 初始表单值（审批态渲染时注入已提交数据）。
   * key 沿用渲染包 dataJson 的命名约定；挂载与到值变化时并入受控值，供展示与提交校验。
   */
  initialValues?: Record<string, any>;
  /** 可选极淡辅助网格线，默认关闭；仅影响未显式设置边框的单元格 */
  showGridlines?: boolean;
  /** 设计器左侧面板强制预览模式；独立/弹窗预览不传时仍按设备自动识别 */
  forcedViewMode?: 'pc' | 'mobile';
  /** 节点「表单页边距」（settings.formContent.margin，custom=true）：作用于内容容器 padding */
  formMargin?: { custom?: boolean; type?: number; top?: number; bottom?: number; left?: number; right?: number };
  /** false 时只渲染只读表单：不安装字段访问器、不执行布局脚本（设计器内嵌预览） */
  interactive?: boolean;
}

/**
 * Excel 设计器 - React 预览组件
 *
 * 使用 Ant Design 原生组件（Input、Select、DatePicker 等）直接渲染布局数据，
 * 不生成 HTML 字符串，保持与设计器一致的 React 技术栈。
 *
 * 对应 既有规范 外部系统同类预览界面 的功能，并作为真实表单呈现：
 *   - readonly（fieldAttr=1）字段禁用输入
 *   - required（fieldAttr=3）字段显示红色 * 并在提交时校验非空
 *   - editable（fieldAttr=2）字段正常可输入
 */
/** 命令式句柄：外层（如发起流程页）用自己的按钮触发表单必填校验，结果经 onSubmit 回调返回 */
export interface ExcelPreviewHandle {
  /** 等价点击头部「提交校验」：校验必填矩阵，并把 values / errors / valid 传给 onSubmit */
  submit: () => void;
}

const ExcelPreview = React.forwardRef<ExcelPreviewHandle, ExcelPreviewProps>(({
  layoutData,
  open,
  onClose,
  onRefresh,
  title = '表单预览',
  readOnly = false,
  standalone = false,
  hideHeader = false,
  nodePermission,
  nodeId,
  onSubmit,
  onValuesChange,
  initialValues,
  instanceId,
  defId,
  formId,
  taskId,
  showGridlines = false,
  forcedViewMode,
  formMargin,
  interactive = true,
}, ref) => {
  // 自定义函数（workflow_formula）：顶层加载一次，经 Context 下发给深层组件求值使用。
  // formId 缺失时只加载全局作用域的函数（不把其它表单的私有函数带进来）。
  const customFns = useCustomFunctionResolver(formId);

  // 流程级运行期设置：水印 / 自定义页面 / 附件与意见策略
  const runtimeSettings = useProcessRuntimeSettings(defId);
  const customPage = runtimeSettings.customPage || {};
  const customPagePath = String(customPage.pagePath || '');
  const customPageValid =
    customPage.enabled === true || customPage.enabled === 1
      ? customPagePath.startsWith('/') && /\.(js|css|jsp)(\?|$)/i.test(customPagePath)
      : false;

  // 自定义页面：js/css 以资源方式注入，jsp 以 iframe 展示；路径白名单由 customPageValid 守卫
  useEffect(() => {
    if (!customPageValid) return undefined;
    const type = String(customPage.resourceType || '').toLowerCase();
    if (type === 'js') {
      const el = document.createElement('script');
      el.src = customPagePath;
      document.head.appendChild(el);
      return () => el.remove();
    }
    if (type === 'css') {
      const el = document.createElement('link');
      el.rel = 'stylesheet';
      el.href = customPagePath;
      document.head.appendChild(el);
      return () => el.remove();
    }
    return undefined;
  }, [customPageValid, customPage.resourceType, customPagePath]);

  // 安装全局字段访问器 window.ExcelPreview（供布局级代码块中的 JS 直接按 id / 字段名操作字段）。
  // 挂载时安装、卸载时清理；布局级脚本在提交后才执行（见下方注入 effect），因此使用前必然已就绪。
  useEffect(() => {
    if (!interactive) return undefined;
    return installFieldDomApi();
  }, [interactive]);

  // 命令式提交：handleSubmit 定义在下方，用 ref 间接引用（保证 hooks 顺序稳定、不受提前 return 影响）
  const handleSubmitRef = useRef<() => void>(() => {});
  useImperativeHandle(ref, () => ({ submit: () => handleSubmitRef.current() }), []);

  // 解析出所有 sheet 列表
  const sheets = useMemo(() => {
    if (!layoutData?.sheets) return [];
    const order = layoutData.sheetOrder || Object.keys(layoutData.sheets);
    // 兼容只写在顶层（既有规范 datajson 形状）的 backgroundImage，补到各 sheet 供表格容器读取
    const topBg = String(layoutData.backgroundImage || '').trim();
    return order
      .map((id) => {
        const s = layoutData.sheets![id];
        if (!s) return null;
        return topBg && !s.backgroundImage ? { ...s, backgroundImage: topBg } : s;
      })
      .filter(Boolean) as SheetLayoutData[];
  }, [layoutData]);

  // 页签容器内容表（既有规范 etables.tab_N → layout.tabTables[tabId]）：
  // 每个标签页一张独立 Excel 布局，供预览按当前页签渲染。
  const tabTables = useMemo(() => {
    const tt = (layoutData as any)?.tabTables;
    return (tt && typeof tt === 'object' ? tt : {}) as Record<string, any>;
  }, [layoutData]);

  /** 每个页签自己的明细表子画布布局：tabDetailTables[tabId][明细表序号] */
  const tabDetailTables = useMemo(() => {
    const tt = (layoutData as any)?.tabDetailTables;
    return (tt && typeof tt === 'object' ? tt : {}) as Record<string, Record<number, any>>;
  }, [layoutData]);

  // 解析各明细表子画布布局（detailTables[idx]），按序号升序；
  // 用于在预览中渲染「嵌套明细表」，与主表标记（detailTableMarker）一一对应，保证数据关联可见。
  // keyPrefix 用于隔离各明细表与主表的表单值命名空间，避免 sheetId 相同导致冲突。
  const detailBlocks = useMemo(() => {
    const dt = (layoutData as any)?.detailTables;
    if (!dt) return [];
    return Object.keys(dt)
      .map((k) => Number(k))
      .filter((idx) => dt[idx] && extractSheets(dt[idx]).length > 0)
      .sort((a, b) => a - b)
      .map((idx) => ({ idx, layout: dt[idx], prefix: `dt${idx}__` }));
  }, [layoutData]);

  // 主表中存在标记（detailTableMarker）的明细表序号集合：这些明细表改为标记格内联嵌套，
  // 不再在底部统一渲染（避免重复）；仅「无标记的孤儿明细表」保留底部兜底。
  const markerIdxSet = useMemo(() => {
    const s = new Set<number>();
    sheets.forEach((sheet) => {
      const cd = sheet.cellData || {};
      Object.values(cd).forEach((row) => {
        Object.values(row || {}).forEach((c: any) => {
          const meta = c?.fieldMeta;
          if (meta?.cellType === 'detailTableMarker' && meta.detailTable != null) s.add(Number(meta.detailTable));
        });
      });
    });
    return s;
  }, [sheets]);

  // 内联嵌套用的明细表布局映射（仅含有标记的序号）
  const detailLayoutMap = useMemo(() => {
    const m: Record<number, any> = {};
    detailBlocks.forEach((b) => { if (markerIdxSet.has(b.idx)) m[b.idx] = b.layout; });
    return m;
  }, [detailBlocks, markerIdxSet]);
  // 公式跨表定位用：包含无标记明细表，避免目标字段找不到
  const allDetailTables = useMemo(() => {
    const m: Record<number, any> = {};
    detailBlocks.forEach((b) => { m[b.idx] = b.layout; });
    return m;
  }, [detailBlocks]);

  // ── PC / 手机 双模式并存：默认按设备自动识别，可手动切换 ──
  const [detectedMobile, setDetectedMobile] = useState<boolean>(() => detectMobile());
  const [viewMode, setViewMode] = useState<'auto' | 'pc' | 'mobile'>('auto');
  useEffect(() => {
    const onResize = () => setDetectedMobile(detectMobile());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const isMobile = forcedViewMode
    ? forcedViewMode === 'mobile'
    : viewMode === 'mobile' || (viewMode === 'auto' && detectedMobile);

  // ── 明细表多行：各明细表当前行数（>=1），每行值命名空间 dt{idx}__r{n}__ ──
  const [detailRowCounts, setDetailRowCounts] = useState<Record<number, number>>({});
  const rowCountOf = (idx: number) => detailRowCounts[idx] ?? 1;
  // 行选中集合（批量删除）：按delRowFun 的 check_mode_{groupid} 行选择框 + check_all_record 全选
  const [detailSelectedRows, setDetailSelectedRows] = useState<Record<number, number[]>>({});

  /**
   * 把「字段名键」的初始值展开成布局「坐标键」（sheetId__r__c）。
   *
   * 背景：快照 / dataJson 用字段名（如 {eeramt: 6000}），而表单受控值与必填校验都按坐标键
   * （sheet1__5__3）存取。草稿续填时只注入字段名键 → 布局必填校验按坐标键找不到值 →
   * 点提交静默失败（无 API 请求，流程卡在草稿）。这里在注入 initialValues 时补一份坐标键。
   * 字段名键保留（出口条件 UEL 用 ${字段名}），两份并存不冲突。
   */
  const withCellKeysFromFieldNames = useCallback((values: Record<string, any>): Record<string, any> => {
    const next: Record<string, any> = { ...(values || {}) };
    const main = (layoutData as any)?.sheets;
    if (!main) return next;
    (Object.keys(main)).forEach((sid: string) => {
      const sheet = main[sid];
      Object.entries(sheet?.cellData || {}).forEach(([rk, rowData]: [string, any]) => {
        Object.entries(rowData || {}).forEach(([ck, cell]: [string, any]) => {
          const meta = (cell as any)?.fieldMeta;
          if (!meta?.fieldName || meta.cellType === 'label' || meta.cellType === 'desc') return;
          const v = values?.[String(meta.fieldName)];
          if (v !== undefined && v !== null && v !== '') {
            const k = cellKey(String(sheet?.id || sid), parseInt(rk, 10), parseInt(ck, 10));
            if (next[k] === undefined) next[k] = v;
          }
        });
      });
    });
    return next;
  }, [layoutData]);

  // 表单受控值 & 必填校验错误（审批态以 initialValues 注入已提交数据）
  const [formValues, setFormValues] = useState<Record<string, any>>(() => withCellKeysFromFieldNames(initialValues ?? {}));
  const formulaFieldValueResolver = useMemo(
    () => buildLayoutFieldValueResolver(layoutData, formValues),
    [layoutData, formValues],
  );
  const formulaFieldValueResolverForPrefix = useCallback((prefix: string) => {
    const m = /^dt(\d+)__r(\d+)__/.exec(prefix || '');
    const overrides = m ? { [`dt${m[1]}`]: Number(m[2]) } : undefined;
    return buildLayoutFieldValueResolver(layoutData, formValues, overrides);
  }, [layoutData, formValues]);
  const [errors, setErrors] = useState<Record<string, boolean>>({});

  // ── 明细表 Excel 导入（P1）：上传 → 预览 → 确认写入 dt{idx}__r{n}__ 坐标键 ──
  const [detailImportIdx, setDetailImportIdx] = useState<number | null>(null);
  const [detailImportPreview, setDetailImportPreview] = useState<any>(null);
  const [detailImportLoading, setDetailImportLoading] = useState(false);

  const handleDetailImportFile = useCallback(async (file: File) => {
    const idx = detailImportIdx;
    if (idx == null || !formId) return false;
    setDetailImportLoading(true);
    try {
      const res: any = await dataApi.previewExcelImport(String(formId), file, undefined, idx);
      setDetailImportPreview(res?.data ?? res);
    } catch (e: any) {
      message.error(e?.msg || e?.message || 'Excel 解析失败');
    } finally {
      setDetailImportLoading(false);
    }
    return false;
  }, [detailImportIdx, formId]);

  const confirmDetailImport = useCallback(() => {
    const idx = detailImportIdx;
    const rows = detailImportPreview?.rows;
    if (idx == null || !Array.isArray(rows) || !rows.length || !layoutData) return;
    // 用明细表布局的第一批 fieldMeta 单元格坐标作为导入值的落点；
    // 每个导入行占一个独立命名空间 dt{idx}__r{n}__。
    const sub = (layoutData as any).detailTables?.[String(idx)];
    const cells: Array<{ cellKey: string; fieldName: string }> = [];
    (sub?.sheetOrder || Object.keys(sub?.sheets || {})).forEach((sid: string) => {
      const sheet = sub?.sheets?.[sid];
      Object.entries(sheet?.cellData || {}).forEach(([r, rowData]: [string, any]) => {
        Object.entries(rowData || {}).forEach(([c, cell]: [string, any]) => {
          const meta = (cell as any)?.fieldMeta;
          if (meta?.fieldName && (meta.cellType == null || meta.cellType === '' || meta.cellType === 'field')) {
            cells.push({ cellKey: `${sheet.id ?? sid}__${r}__${c}`, fieldName: String(meta.fieldName) });
          }
        });
      });
    });
    setFormValues((prev) => {
      const next = { ...prev };
      const offset = detailRowCounts[idx] ?? 1; // 追加到现有行之后
      rows.forEach((row: any, i: number) => {
        const n = offset + i;
        cells.forEach(({ cellKey, fieldName }) => {
          const v = row[fieldName];
          if (v !== undefined && v !== null && v !== '') next[`dt${idx}__r${n}__${cellKey}`] = v;
        });
      });
      return next;
    });
    setDetailRowCounts((prev) => ({ ...prev, [idx]: (prev[idx] ?? 1) + rows.length }));
    message.success(`已导入 ${rows.length} 行明细，请核对后保存`);
    setDetailImportPreview(null);
    setDetailImportIdx(null);
  }, [detailImportIdx, detailImportPreview, layoutData, detailRowCounts]);

  const detailImportModal = (
    <Modal
      title={`导入明细表 ${detailImportIdx ?? ''} - Excel`}
      open={detailImportIdx != null}
      onCancel={() => { setDetailImportIdx(null); setDetailImportPreview(null); }}
      onOk={confirmDetailImport}
      okText={`追加 ${detailImportPreview?.rows?.length ?? 0} 行`}
      okButtonProps={{ disabled: !detailImportPreview?.rows?.length, loading: detailImportLoading }}
      width={800}
      destroyOnHidden
    >
      <Alert type="info" showIcon style={{ marginBottom: 12 }}
        message="表头需与明细表字段名一致；导入行会追加到现有明细行之后，请核对后保存。" />
      <Upload accept=".xlsx" showUploadList={false} beforeUpload={handleDetailImportFile}>
        <Button icon={<UploadOutlined />} loading={detailImportLoading}>选择 Excel 文件</Button>
      </Upload>
      {!!detailImportPreview?.rows?.length && (
        <Table size="small" style={{ marginTop: 12 }}
          rowKey={(r: any) => String(r._excelRow ?? Math.random())}
          dataSource={detailImportPreview.rows}
          pagination={{ pageSize: 5 }}
          columns={[
            { title: '行', dataIndex: '_excelRow', width: 60 },
            ...Object.keys(detailImportPreview.rows[0] || {})
              .filter((k) => k !== '_excelRow')
              .slice(0, 6)
              .map((k) => ({ title: k, dataIndex: k, ellipsis: true })),
          ]}
        />
      )}
    </Modal>
  );

  // 弹窗打开时重置（审批态保留注入的初始值）
  useEffect(() => {
    if (open) {
      const injected = withCellKeysFromFieldNames(initialValues ?? {});
      setFormValues(injected);
      setErrors({});
      // 明细多行回显：从 initialValues 的 dt{idx}__r{n}__ 坐标键推断各表明细行数。
      // 旧实现恒置 {}（默认 1 行），导致保存过的多行明细重开后只显示第一行。
      const inferred: Record<number, number> = {};
      Object.keys(injected).forEach((k) => {
        const m = /^dt(\d+)__r(\d+)__/.exec(k);
        if (!m) return;
        const idx = Number(m[1]);
        const n = Number(m[2]);
        inferred[idx] = Math.max(inferred[idx] ?? 1, n + 1);
      });
      setDetailRowCounts(inferred);
      setDetailSelectedRows({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 受控值变化对外通知（可编辑态：外层据此实时读取用户填写值，无需点内部提交按钮）
  const onValuesChangeRef = useRef<ExcelPreviewProps['onValuesChange']>(undefined);
  onValuesChangeRef.current = onValuesChange;
  const valuesNotifyRef = useRef(false);
  useEffect(() => {
    // 跳过首次（initialValues 注入 / 挂载初始值不算用户改动）
    if (!valuesNotifyRef.current) {
      valuesNotifyRef.current = true;
      return;
    }
    onValuesChangeRef.current?.(formValues);
  }, [formValues]);

  // 初始值异步到达（渲染包晚于挂载）时并入受控值。
  // 用 lastInitialRef 记录「已合并过的初始值引用」：引用不变（父组件 useMemo 后每次重渲染传入同一对象）
  // 则跳过合并，避免 合并 → onValuesChange 通知外层 → 外层 setFormValues → 重渲染 → 新 initialValues → 再合并 的死循环。
  const lastInitialRef = useRef<any>(null);
  useEffect(() => {
    if (initialValues && initialValues !== lastInitialRef.current) {
      lastInitialRef.current = initialValues;
      if (Object.keys(initialValues).length > 0) {
        const expanded = withCellKeysFromFieldNames(initialValues);
        setFormValues((prev) => ({ ...expanded, ...prev }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialValues]);

  // ── 布局级代码块：表单 DOM 渲染完成后注入并执行脚本 ──
  // 按loadScript()：清空宿主容器后把脚本内容 append 进去执行。
  // 用 setTimeout 保证在 React 提交（宿主容器挂载到 DOM）之后再执行，否则取不到容器。
  const layoutScript = useMemo(() => getLayoutScript(layoutData), [layoutData]);
  useEffect(() => {
    if (!interactive) return undefined;
    if (!layoutScript) return undefined;
    if (!standalone && !open) return undefined;
    const timer = setTimeout(() => runLayoutScript(layoutScript), 0);
    return () => clearTimeout(timer);
  }, [interactive, layoutScript, open, standalone]);

  // ── 明细表行操作（按detailOperate：addRow / copyRow / delRow）──
  // 新增行：末尾追加空行
  const handleAddDetailRow = useCallback((idx: number) => {
    setDetailRowCounts((prev) => ({ ...prev, [idx]: (prev[idx] ?? 1) + 1 }));
  }, []);

  // 复制行：先追加新行，再把源行的值赋到新行（既有规范 copyRow 语义）
  const handleCopyDetailRow = useCallback(
    (idx: number, rowIdx: number) => {
      const base = `dt${idx}__`;
      const target = detailRowCounts[idx] ?? 1; // 新行 = 追加到末尾
      const srcPrefix = `${base}r${rowIdx}__`;
      const dstPrefix = `${base}r${target}__`;
      setFormValues((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          if (k.startsWith(srcPrefix)) next[dstPrefix + k.slice(srcPrefix.length)] = next[k];
        });
        return next;
      });
      setDetailRowCounts((prev) => ({ ...prev, [idx]: (prev[idx] ?? 1) + 1 }));
    },
    [detailRowCounts],
  );

  // 删除行：删除该行并把后续行前移、重排行号（既有规范 delRow 语义）；至少保留 1 行
  const handleDeleteDetailRow = useCallback((idx: number, rowIdx: number) => {
    const base = `dt${idx}__`;
    const rowRe = new RegExp(`^${base}r(\\d+)__(.*)$`);
    const shiftKey = (k: string, removed: number): string | null => {
      const m = k.match(rowRe);
      if (!m) return k;
      const r = parseInt(m[1], 10);
      if (r === removed) return null;                       // 删除
      return r > removed ? `${base}r${r - 1}__${m[2]}` : k;  // 后续行前移
    };
    setFormValues((prev) => {
      const next: Record<string, any> = {};
      Object.keys(prev).forEach((k) => {
        const nk = shiftKey(k, rowIdx);
        if (nk !== null) next[nk] = prev[k];
      });
      return next;
    });
    setErrors((prev) => {
      const next: Record<string, boolean> = {};
      Object.keys(prev).forEach((k) => {
        const nk = shiftKey(k, rowIdx);
        if (nk !== null) next[nk] = prev[k];
      });
      return next;
    });
    setDetailRowCounts((prev) => ({ ...prev, [idx]: Math.max(1, (prev[idx] ?? 1) - 1) }));
    // 选中行同步前移，并去掉被删除的那一行
    setDetailSelectedRows((prev) => ({
      ...prev,
      [idx]: (prev[idx] ?? []).map((r) => (r > rowIdx ? r - 1 : r)).filter((r) => r !== rowIdx),
    }));
  }, []);

  // 勾选 / 取消勾选某一行（批量删除用）
  const handleToggleDetailRow = useCallback((idx: number, rowIdx: number, checked: boolean) => {
    setDetailSelectedRows((prev) => {
      const cur = prev[idx] ?? [];
      const next = checked ? Array.from(new Set([...cur, rowIdx])) : cur.filter((r) => r !== rowIdx);
      return { ...prev, [idx]: next.sort((a, b) => a - b) };
    });
  }, []);

  // 全选 / 取消全选（按check_all_record）
  const handleToggleAllDetailRows = useCallback(
    (idx: number, checked: boolean) => {
      setDetailSelectedRows((prev) => ({
        ...prev,
        [idx]: checked ? Array.from({ length: detailRowCounts[idx] ?? 1 }, (_, n) => n) : [],
      }));
    },
    [detailRowCounts],
  );

  // 批量删除选中行（按delRowFun）：一次删除多行，剩余行按原顺序重排行号
  const handleDeleteSelectedDetailRows = useCallback(
    (idx: number) => {
      const selected = detailSelectedRows[idx] ?? [];
      if (selected.length === 0) return;
      const base = `dt${idx}__`;
      const total = detailRowCounts[idx] ?? 1;
      const sel = new Set(selected);
      // 旧行号 → 新行号：保留未选中的行且顺序不变
      const remain: number[] = [];
      for (let i = 0; i < total; i++) if (!sel.has(i)) remain.push(i);
      const remap = new Map<number, number>();
      remain.forEach((oldIdx, newIdx) => remap.set(oldIdx, newIdx));
      const rowRe = new RegExp(`^${base}r(\\d+)__(.*)$`);
      const shiftKey = (k: string): string | null => {
        const m = k.match(rowRe);
        if (!m) return k;
        const nw = remap.get(parseInt(m[1], 10));
        return nw === undefined ? null : `${base}r${nw}__${m[2]}`;
      };
      setFormValues((prev) => {
        const next: Record<string, any> = {};
        Object.keys(prev).forEach((k) => {
          const nk = shiftKey(k);
          if (nk !== null) next[nk] = prev[k];
        });
        return next;
      });
      setErrors((prev) => {
        const next: Record<string, boolean> = {};
        Object.keys(prev).forEach((k) => {
          const nk = shiftKey(k);
          if (nk !== null) next[nk] = prev[k];
        });
        return next;
      });
      setDetailRowCounts((prev) => ({ ...prev, [idx]: Math.max(1, remain.length) }));
      setDetailSelectedRows((prev) => ({ ...prev, [idx]: [] }));
    },
    [detailSelectedRows, detailRowCounts],
  );

  // 字段值变化：同步 state 并清除该字段的错误标记
  const handleFieldChange = useCallback((key: string, v: any) => {
    setFormValues((prev) => ({ ...prev, [key]: v }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
  }, []);

  // 提交校验：遍历所有必填字段（含各明细表子画布），未填写则标记错误
  const handleSubmit = () => {
    console.log('[WF] ExcelPreview.handleSubmit 进入');
    const newErrors: Record<string, boolean> = {};
    /** 缺失的必填字段名（去重；明细表同一字段多行只报一次，避免 toast 被刷屏） */
    const missingLabels = new Set<string>();
    // 主表 + 各明细表统一遍历，明细字段 key 带各自 keyPrefix 命名空间
    const blocks: { sheets: SheetLayoutData[]; prefix: string }[] = [
      { sheets, prefix: '' },
      // 明细表逐行校验：每行独立命名空间 dt{idx}__r{n}__，新增/复制出的行一并校验
      ...detailBlocks.flatMap((b) =>
        Array.from({ length: rowCountOf(b.idx) }).map((_, n) => ({
          sheets: extractSheets(b.layout),
          prefix: `${b.prefix}r${n}__`,
        })),
      ),
    ];
    blocks.forEach(({ sheets: blockSheets, prefix }) => {
      blockSheets.forEach((sheet) => {
        const cellData = sheet.cellData || {};
        Object.entries(cellData).forEach(([rk, rowData]) => {
          const r = parseInt(rk, 10);
          Object.entries(rowData || {}).forEach(([ck, cell]) => {
            const c = parseInt(ck, 10);
            const meta = (cell as CellDataItem).fieldMeta;
            if (!meta || meta.cellType !== 'field' || !(meta.fieldAttr === 3 || meta.required)) return;
            const key = `${prefix}${cellKey(sheet.id, r, c)}`;
            const v = formValues[key];
            if (isEmptyValue(meta.fieldType, v)) {
              newErrors[key] = true;
              missingLabels.add(String(meta.fieldLabel || meta.fieldName || key));
            }
          });
        });
      });
    });

    setErrors(newErrors);
    const cnt = Object.keys(newErrors).length;
    if (cnt > 0) {
      // 带上具体字段名：只说「请检查标红字段」时，长表单/明细表里用户常常找不到是哪一个。
      // 最多列 5 个，超出只报数量，避免 toast 被撑爆。
      const labels = Array.from(missingLabels);
      const shown = labels.slice(0, 5).join('、');
      const tail = labels.length > 5 ? ` 等 ${labels.length} 个字段` : '';
      message.error(
        labels.length
          ? `有 ${cnt} 个必填项未填写（${shown}${tail}），请检查标红字段`
          : `有 ${cnt} 个必填项未填写，请检查标红字段`,
      );
    } else {
      message.success('校验通过，所有必填项均已填写');
    }
    console.log('[WF] ExcelPreview.handleSubmit 完成, 缺失必填数=', cnt, 'valid=', cnt === 0);
    onSubmit?.(formValues, newErrors, cnt === 0);
  };
  // 供命令式句柄（ref.submit）调用：外层自绘「提交」按钮时走同一套必填校验
  handleSubmitRef.current = handleSubmit;

  // 导出布局 JSON
  const handleDownload = () => {
    if (!layoutData) return;
    const blob = new Blob([JSON.stringify(layoutData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `layout-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // 打印
  const handlePrint = () => {
    window.print();
  };

  // 预览主体（空态 / 工作表列表）：弹窗与独立页面共用
  // 空态（PC / 手机共用）
  const emptyContent = !layoutData ? (
    <div style={{ textAlign: 'center', padding: '60px 0' }}>
      <FileTextOutlined style={{ fontSize: 48, color: '#ccc', marginBottom: 16 }} />
      <div>
        <Text type="secondary">暂无布局数据，请先在设计器中编辑并保存</Text>
      </div>
    </div>
  ) : sheets.length === 0 && detailBlocks.length === 0 ? (
    <div style={{ textAlign: 'center', padding: '60px 0' }}>
      <Text type="warning">布局数据中没有工作表</Text>
    </div>
  ) : null;

  // 底部兜底：仅渲染「无主表标记的孤儿明细表」；有标记的明细表已在对应标记格内联嵌套（数据关联位置可见）
  const orphanBlocks = detailBlocks.filter((b) => !markerIdxSet.has(b.idx));

  // PC 端：按 Excel 网格还原（合并单元格/列宽/样式），明细表为多行卡片
  const pcContent =
    emptyContent ?? (
      <div className="excel-preview-react-container">
        {sheets.map((sheet, idx) => (
          <div key={sheet.id || idx} style={{ marginBottom: idx < sheets.length - 1 || detailBlocks.length > 0 ? 24 : 0 }}>
            <SheetPreviewForm
              sheet={sheet}
              formValues={formValues}
              errors={errors}
              onFieldChange={handleFieldChange}
              readOnly={readOnly}
              nodePermission={nodePermission}
              tabTables={tabTables}
              tabDetailTables={tabDetailTables}
              inlineDetailTables={detailLayoutMap}
              allDetailTables={allDetailTables}
              formulaFieldValueResolver={formulaFieldValueResolver}
              formulaFieldValueResolverForPrefix={formulaFieldValueResolverForPrefix}
              detailRowCounts={detailRowCounts}
              onAddDetailRow={handleAddDetailRow}
              onCopyDetailRow={handleCopyDetailRow}
              onDeleteDetailRow={handleDeleteDetailRow}
              detailSelectedRows={detailSelectedRows}
              onToggleDetailRow={handleToggleDetailRow}
              onToggleAllDetailRows={handleToggleAllDetailRows}
              onDeleteSelectedDetailRows={handleDeleteSelectedDetailRows}
              instanceId={instanceId}
              defId={defId}
              showGridlines={showGridlines}
            />
          </div>
        ))}
        {orphanBlocks.map((b) => (
          <div key={`dt-${b.idx}`} style={{ marginTop: 24 }}>
            <DetailBlock
              layout={b.layout}
              prefix={b.prefix}
              rowCount={rowCountOf(b.idx)}
              formValues={formValues}
              errors={errors}
              onFieldChange={handleFieldChange}
              readOnly={readOnly}
              nodePermission={nodePermission}
              onAddRow={() => handleAddDetailRow(b.idx)}
              onImportExcel={formId && !readOnly ? () => setDetailImportIdx(b.idx) : undefined}
              onCopyRow={(n) => handleCopyDetailRow(b.idx, n)}
              onDeleteRow={(n) => handleDeleteDetailRow(b.idx, n)}
              selectedRows={detailSelectedRows[b.idx] ?? []}
              onToggleSelect={(n, checked) => handleToggleDetailRow(b.idx, n, checked)}
              onToggleSelectAll={(checked) => handleToggleAllDetailRows(b.idx, checked)}
              onDeleteSelected={() => handleDeleteSelectedDetailRows(b.idx)}
              instanceId={instanceId}
              defId={defId}
              showGridlines={showGridlines}
            />
          </div>
        ))}
      </div>
    );

  // 手机端：把网格列表化为「标签 + 控件」纵向流（单列、满宽、触控友好），明细表同为多行卡片
  const mobileContent =
    emptyContent ?? (
      <div className="excel-preview-react-container" style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        {sheets.map((sheet, idx) => (
          <div key={sheet.id || idx} className="mf-excel-sheet-card" style={{ marginBottom: 16 }}>
            {/* 多工作表时给出表名，避免手机端纵向堆叠后无法区分 */}
            {sheets.length > 1 && (
              <div style={{ padding: '6px 4px', color: EXCEL_PREVIEW_TOKENS.color.label, fontSize: 12 }}>{sheet.name}</div>
            )}
            <MobileSheetForm
              sheet={sheet}
              formValues={formValues}
              errors={errors}
              onFieldChange={handleFieldChange}
              readOnly={readOnly}
              nodePermission={nodePermission}
              tabTables={tabTables}
              tabDetailTables={tabDetailTables}
              inlineDetailTables={detailLayoutMap}
              allDetailTables={allDetailTables}
              formulaFieldValueResolver={formulaFieldValueResolver}
              formulaFieldValueResolverForPrefix={formulaFieldValueResolverForPrefix}
              detailRowCounts={detailRowCounts}
              onAddDetailRow={handleAddDetailRow}
              onCopyDetailRow={handleCopyDetailRow}
              onDeleteDetailRow={handleDeleteDetailRow}
              detailSelectedRows={detailSelectedRows}
              onToggleDetailRow={handleToggleDetailRow}
              onToggleAllDetailRows={handleToggleAllDetailRows}
              onDeleteSelectedDetailRows={handleDeleteSelectedDetailRows}
              instanceId={instanceId}
              defId={defId}
              showGridlines={showGridlines}
            />
          </div>
        ))}
        {orphanBlocks.map((b) => (
          <div key={`dt-${b.idx}`} style={{ marginBottom: 16 }}>
            <DetailBlock
              layout={b.layout}
              prefix={b.prefix}
              mobile
              rowCount={rowCountOf(b.idx)}
              formValues={formValues}
              errors={errors}
              onFieldChange={handleFieldChange}
              readOnly={readOnly}
              nodePermission={nodePermission}
              onAddRow={() => handleAddDetailRow(b.idx)}
              onImportExcel={formId && !readOnly ? () => setDetailImportIdx(b.idx) : undefined}
              onCopyRow={(n) => handleCopyDetailRow(b.idx, n)}
              onDeleteRow={(n) => handleDeleteDetailRow(b.idx, n)}
              selectedRows={detailSelectedRows[b.idx] ?? []}
              onToggleSelect={(n, checked) => handleToggleDetailRow(b.idx, n, checked)}
              onToggleSelectAll={(checked) => handleToggleAllDetailRows(b.idx, checked)}
              onDeleteSelected={() => handleDeleteSelectedDetailRows(b.idx)}
              instanceId={instanceId}
              defId={defId}
              showGridlines={showGridlines}
            />
          </div>
        ))}
      </div>
    );

  // 末尾挂「布局级代码块」宿主容器（等价于 既有规范 的 #customScriptDiv）：
  // 容器由 React 渲染为空 div，脚本内容以操作 DOM 的方式 append 进去执行；
  // 放在内容之后，避免注入的 HTML 把表单整体挤下去。
  const watermarkEnabled =
    runtimeSettings.function?.enableWaterMark === true || runtimeSettings.function?.enableWaterMark === 1;
  const runtimeOverlay = (
    <>
      {watermarkEnabled ? (
        <div
          aria-hidden
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 'clamp(28px, 8vw, 72px)',
            fontWeight: 700,
            color: 'var(--th-text, #333)',
            opacity: 0.06,
            transform: 'rotate(-25deg)',
            whiteSpace: 'nowrap',
            maxWidth: '100vw',
            overflow: 'hidden',
          }}
        >
          {`内部流程 · ${title || '流程表单'}`}
        </div>
      ) : null}
      {customPageValid && String(customPage.resourceType || '').toLowerCase() === 'jsp' ? (
        <iframe
          title="流程自定义页面"
          src={customPagePath}
          sandbox="allow-scripts allow-same-origin"
          style={{ width: '100%', height: 120, border: '1px solid var(--th-border, #f0f0f0)', borderRadius: 6 }}
        />
      ) : null}
    </>
  );

  // 节点表单页边距（settings.formContent.margin）：custom=true 时应用到内容容器；
  // 包在 content 层可覆盖 standalone/审批态/打印（window.print 打印同一 DOM）全部场景。
  const marginStyle: React.CSSProperties | undefined = formMargin?.custom && Number(formMargin.type) === 0
    ? {
        paddingTop: formMargin.top,
        paddingBottom: formMargin.bottom,
        paddingLeft: formMargin.left,
        paddingRight: formMargin.right,
        boxSizing: 'border-box',
      }
    : undefined;
  const content = (
    <div style={marginStyle} className={marginStyle ? 'wf-form-margin' : undefined}>
      <CustomFunctionContext.Provider value={customFns}>
        <ElementContext.Provider value={{ instanceId, defId, nodeId, formId, taskId, formValues }}>
          {runtimeOverlay}
          {isMobile ? mobileContent : pcContent}
          <div id={LAYOUT_SCRIPT_HOST_ID} />
        </ElementContext.Provider>
      </CustomFunctionContext.Provider>
    </div>
  );

  // 操作按钮：弹窗里作为 footer，独立页面里作为顶部工具栏
  const closeLabel = window.opener ? '返回编辑' : standalone ? '关闭页面' : '关闭';
  const actions = (
    <Space wrap>
      {/* PC / 手机 双模式并存：自动=按设备识别切换，也可手动指定 */}
      <Segmented
        value={viewMode}
        onChange={(v) => setViewMode(v as 'auto' | 'pc' | 'mobile')}
        options={[
          { label: '自动', value: 'auto' },
          { label: 'PC', value: 'pc' },
          { label: '手机', value: 'mobile' },
        ]}
      />
      {onRefresh && (
        <Button icon={<ReloadOutlined />} title="刷新预览数据" aria-label="刷新预览数据" onClick={onRefresh}>
          <span className="excel-preview-action-label">刷新</span>
        </Button>
      )}
      <Button icon={<SendOutlined />} type="primary" title="提交校验" aria-label="提交校验" onClick={handleSubmit}>
        <span className="excel-preview-action-label">提交校验</span>
      </Button>
      <Button icon={<PrinterOutlined />} title="打印" aria-label="打印" onClick={handlePrint}>
        <span className="excel-preview-action-label">打印</span>
      </Button>
      <Button icon={<DownloadOutlined />} title="导出JSON" aria-label="导出JSON" onClick={handleDownload}>
        <span className="excel-preview-action-label">导出JSON</span>
      </Button>
      <Button icon={<CloseOutlined />} title={closeLabel} aria-label={closeLabel} onClick={onClose}>
        <span className="excel-preview-action-label">{closeLabel}</span>
      </Button>
    </Space>
  );

  // 嵌套模式：外层已提供头部/操作区，这里只渲染表单本身（供「流程表单面板」内嵌）
  if (standalone && hideHeader) {
    return <>{content}</>;
  }

  // 独立页面模式：不套 Modal，全屏渲染（用于新标签页预览，避免打开空白页签）
  // 默认支持手机端适配：窄屏减少内边距、头部操作区自动换行，配合表格卡片横向滚动。
  if (standalone) {
    return (
      <>
        <style>{`
          .excel-preview-page { width: 100%; box-sizing: border-box; }
          .excel-preview-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; position: sticky; top: 0; z-index: 10; }
          .excel-preview-content { width: 100%; max-width: 1280px; margin: 0 auto; }
          @media (max-width: 768px) {
            .excel-preview-page { padding: 10px !important; }
            .excel-preview-header {
              margin-bottom: 12px !important;
              padding: 12px 14px !important;
              border-radius: 14px !important;
              box-shadow: 0 4px 16px rgba(22,119,255,0.10) !important;
              border-top: 3px solid var(--th-primary, #1677ff) !important;
            }
            .excel-preview-header h4.ant-typography,
            .excel-preview-header .ant-typography-h4 { font-size: 17px !important; }
            .excel-preview-header .ant-space { width: 100%; gap: 8px; }
            .excel-preview-header .ant-space-item { margin-right: 0 !important; }
            .excel-preview-header .ant-btn {
              min-width: 44px; min-height: 44px; padding-inline: 10px;
              border-radius: 10px;
            }
            .excel-preview-header .ant-btn-primary {
              box-shadow: 0 2px 8px rgba(22,119,255,0.28);
            }
            .excel-preview-header .ant-segmented { width: 100%; }
            .excel-preview-header .ant-segmented-item { min-height: 40px; }
            .excel-preview-action-label { display: none; }
            .excel-preview-content {
              border-radius: 14px;
              box-shadow: 0 2px 10px rgba(0,0,0,0.04);
              padding: 4px;
            }
            /* 手机端表单：浅灰底上一张窄白卡，字段是「标签 + 值 + 下边框」紧凑行 */
            .excel-preview-react-container { padding: 0 4px; }
            .mf-excel-sheet-card {
              background: var(--th-bg-container, #fff);
              border: 1px solid var(--th-border, #f0f0f0);
              border-radius: 12px;
              box-shadow: 0 4px 16px rgba(0,0,0,0.06);
              padding: 6px 14px;
              margin-left: auto;
              margin-right: auto;
              max-width: 560px;
            }
            .mf-excel-sheet-card > div > div[style*='border-bottom'] {
              min-height: 44px;
            }
            .excel-preview-content [style*='max-width: 420px'],
            .excel-preview-content [style*='maxWidth: 420px'] { max-width: 100% !important; }
            .excel-preview-content [style*='min-width: 320px'],
            .excel-preview-content [style*='minWidth: 320px'] { min-width: 0 !important; }
          }
        `}</style>
        <div className="excel-preview-page" style={{ minHeight: '100vh', background: 'var(--th-bg-layout, #f0f2f5)', padding: 24, boxSizing: 'border-box' }}>
          <div
            className="excel-preview-header"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 16,
              background: 'var(--th-bg-container, #fff)',
              padding: '12px 16px',
              borderRadius: 8,
              boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
            }}
          >
            <div>
              <Typography.Title level={4} style={{ margin: 0 }}>
                {title}
              </Typography.Title>
              <Text type="secondary" style={{ fontSize: 12 }}>
                基于最近一次设计快照 · 可切换 PC/手机查看
              </Text>
            </div>
            {actions}
          </div>
          <div className="excel-preview-content">{content}</div>
        </div>
        {detailImportModal}
      </>
    );
  }

  return (
    <Modal
      title={title}
      open={open}
      onCancel={onClose}
      width={1000}
      footer={actions}
      destroyOnHidden
      styles={{
        body: {
          padding: '0',
          height: 'calc(100vh - 130px)',
          overflow: 'auto',
          background: 'var(--th-bg-layout, #f0f2f5)',
        },
      }}
    >
      {content}
      {detailImportModal}
    </Modal>
  );
});

ExcelPreview.displayName = 'ExcelPreview';

export default ExcelPreview;
