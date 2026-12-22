import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { PageContainer } from '@ant-design/pro-components';
import {
  App,
  Button,
  Card,
  Spin,
  Divider,
  Space,
  Tooltip,
  Modal,
  Dropdown,
  Select,
} from 'antd';
import {
  SaveOutlined,
  EyeOutlined,
  DownloadOutlined,
  UploadOutlined,
  UndoOutlined,
  RedoOutlined,
  CheckCircleOutlined,
  EditOutlined,
  LockOutlined,
  EyeInvisibleOutlined,
  StopOutlined,
  TableOutlined,
  ApartmentOutlined,
} from '@ant-design/icons';
import { useNavigate, useSearchParams } from '@umijs/max';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import FieldPalette from './components/FieldPalette';
import UniverExcelGrid from './components/UniverExcelGrid';
import ExcelRibbon, { INSERT_DEFS, type InsertDef } from './components/ExcelRibbon';
import AreaStylePreviewPanel from './components/AreaStylePreviewPanel';
import {
  registerDesignerRibbon,
  resetDesignerRibbon,
  setUsedDetailTables,
  setDesignerRibbonOptions,
} from './ribbonRegistry';
import PropertyPanel from './components/PropertyPanel';
import TabEditor from './components/TabEditor';
import ElementConfigModal from './components/ElementConfigModal';
import CustomFunctionDialog from './components/CustomFunctionDialog';
import { customFormulaApi, formApi } from '@/services/formmode';
import type { CustomFormula, FormulaConfig } from './utils/formulaUtils';
import { buildTabGroupConfig, nextTabId, parseTabGroup, normalizeElementConfig, isElementInlineEditable, type TabGroupConfig } from './elementSchema';
import LayoutStructurePanel from './components/LayoutStructurePanel';
import type { StructField } from './components/LayoutStructurePanel';
import ExcelPreview from './components/ExcelPreview';
import FormulaDialog, { type FormulaDialogPayload, type FormulaDataField } from './components/FormulaDialog';
import { EXCEL_PREVIEW_DATA_KEY } from './ExcelPreviewPage';
// 布局级代码块：存库需 base64 编码，规避后端 XSS 过滤剥掉 <script> 标签
import { encodeScriptForStorage, decodeScriptFromStorage } from './utils/runLayoutScript';
import { saveFormLayout, getFormLayout } from '@/services/formmode/formLayoutApi';
import { LAYOUT_TYPES } from './layoutTypes';
import { fieldDefinitionApi } from '@/services/formmode';
// 字段类型编码 → 控件类型 / 中文标签的单一来源（含历史布局类型回填）
import { backfillLayoutFieldMeta, mapFieldToControlType } from '@/components/FormMode/fieldTypes';

/**
 * 收集主表布局中实际存在的明细表标记序号（cellType==='detailTableMarker' 的 fieldMeta.detailTable）。
 * 用于剔除「标记被替换/删除后仍残留在 detailTables 的孤儿明细表」，避免保存/预览时把已不存在的明细表一并写出。
 */
const collectUsedDetailTables = (layout: any): Set<number> => {
  const used = new Set<number>();
  if (!layout) return used;
  const sheets = layout.sheets ? Object.values(layout.sheets) : [];
  sheets.forEach((sheet: any) => {
    const cellData = sheet?.cellData || {};
    Object.values(cellData).forEach((row: any) => {
      if (!row) return;
      Object.values(row).forEach((cell: any) => {
        const meta = cell?.fieldMeta;
        if (meta && meta.cellType === 'detailTableMarker' && meta.detailTable != null) {
          used.add(Number(meta.detailTable));
        }
      });
    });
  });
  return used;
};

// 仅保留主表中仍有标记存在的明细表子画布布局（剔除孤儿）
const pruneDetailTables = (
  detailTables: Record<number, any> | undefined,
  used: Set<number>,
): Record<number, any> => {
  const src = detailTables || {};
  const next: Record<number, any> = {};
  Object.keys(src).forEach((k) => {
    if (used.has(Number(k))) next[Number(k)] = src[Number(k)];
  });
  return next;
};

/**
 * 收集布局里所有可能的 cellData 容器（**形状无关**）。
 *
 * ⚠️ 同一个布局有两种形态：
 *   1) 标准形态：{ sheets: { sheet1: { cellData } } }        —— 后端 layoutJson / saveLayoutData() 返回值
 *   2) parentData 形态：{ Sheet1: { sheets: {...} }, cellData } —— 画布内部保存时 onLayoutChange 回传的对象
 * 画布的「防篡改守护定时器」等内部保存会把 layoutData 换成形态 2（**没有 sheets 键**），
 * 只按形态 1 读取会导致「双击页签单元格打不开编辑面」。
 */
const collectCellDataMaps = (layout: any): any[] => {
  const maps: any[] = [];
  if (!layout || typeof layout !== 'object') return maps;
  const push = (cd: any) => {
    if (cd && typeof cd === 'object' && !maps.includes(cd)) maps.push(cd);
  };
  // 形态 2：顶层 cellData
  push(layout.cellData);
  // 形态 1：layout.sheets[*].cellData
  const sheets = layout.sheets;
  if (sheets && typeof sheets === 'object') {
    Object.keys(sheets).forEach((id) => {
      push(sheets[id]?.cellData);
    });
  }
  // 形态 2：layout[sheetName].sheets[*].cellData
  Object.keys(layout).forEach((k) => {
    const sub = layout[k];
    if (!sub || typeof sub !== 'object' || !sub.sheets || typeof sub.sheets !== 'object') return;
    Object.keys(sub.sheets).forEach((id) => {
      push(sub.sheets[id]?.cellData);
    });
  });
  return maps;
};

/**
 * 收集主表布局中仍被「标签页容器」引用的页签 id（既有规范 etables.tab_N）。
 * 与 collectUsedDetailTables 同理：页签被删除后其独立布局不应残留，
 * 否则「孤儿页签内容」会在保存时回流，或预览时多出一张无主的表。
 */
const collectUsedTabIds = (layout: any): Set<string> => {
  const used = new Set<string>();
  if (!layout) return used;
  collectCellDataMaps(layout).forEach((cellData) => {
    Object.values(cellData).forEach((row: any) => {
      if (!row) return;
      Object.values(row).forEach((cell: any) => {
        const meta = cell?.fieldMeta;
        if (meta?.cellType !== 'element' || meta?.elementType !== 'tab') return;
        const cfg = meta.elementConfig || {};
        Object.keys(cfg).forEach((k) => {
          if (!/^order_\d+$/.test(k)) return;
          // order_N = "tab_1,页签名"：取逗号前的页签 id
          const id = String(cfg[k] || '').split(',')[0].trim();
          if (id) used.add(id);
        });
      });
    });
  });
  return used;
};

/** 剔除已无页签容器引用的孤儿页签独立布局 */
const pruneTabTables = (
  tabTables: Record<string, any> | undefined,
  used: Set<string>,
): Record<string, any> => {
  const src = tabTables || {};
  const next: Record<string, any> = {};
  Object.keys(src).forEach((k) => {
    if (used.has(k)) next[k] = src[k];
  });
  return next;
};

/** 收集某套布局（主表 + 明细表）里已使用的字段 key，供字段面板置灰；不跨画布混算 */
const buildUsedFieldKeys = (
  layout: any,
  details: Record<string | number, any> | undefined,
  gridUsedKeys?: Set<string> | null,
): Set<string> => {
  const keys = new Set<string>();
  if (gridUsedKeys) gridUsedKeys.forEach((k) => keys.add(k));
  const scopeOf = (detailTable: any, fallback?: number) => {
    const dt = Number(detailTable ?? fallback ?? 0);
    return dt > 0 ? `dt${dt}` : 'main';
  };
  const collectFromCellData = (cellData: any, fallbackDt?: number) => {
    Object.values(cellData || {}).forEach((rowData: any) => {
      Object.values(rowData || {}).forEach((cell: any) => {
        const meta = cell?.fieldMeta;
        if (!meta) return;
        if (meta.fieldId !== undefined && meta.fieldId !== null && meta.fieldId !== '') {
          keys.add(`${String(meta.fieldId)}_${meta.cellType}`);
        }
        const rawName = String(meta.fieldName || '');
        if (!rawName) return;
        const baseName = meta.cellType === 'label' && rawName.endsWith('_label')
          ? rawName.slice(0, -6)
          : rawName;
        keys.add(`${scopeOf(meta.detailTable, fallbackDt)}:${baseName}_${meta.cellType}`);
      });
    });
  };
  try {
    const sheets = layout?.sheets;
    if (sheets) {
      Object.values(sheets).forEach((sheet: any) => { collectFromCellData(sheet?.cellData); });
    } else {
      collectFromCellData(layout?.cellData);
    }
  } catch (e) {
    console.warn('[ExcelDesign] 解析已放置字段失败:', e);
  }
  try {
    Object.entries(details || {}).forEach(([idx, lay]: [string, any]) => {
      const detailIdx = Number(idx);
      const sheets = lay?.sheets;
      if (sheets) {
        Object.values(sheets).forEach((sheet: any) => { collectFromCellData(sheet?.cellData, detailIdx); });
      } else {
        collectFromCellData(lay?.cellData, detailIdx);
      }
    });
  } catch (e) {
    console.warn('[ExcelDesign] 解析明细表已放置字段失败:', e);
  }
  return keys;
};

/**
 * 页签独立明细表：一个页签一套 detailTables，随 tabDetailTables[tabId] 持久化。
 * 删除页签、或页签内的明细表标记被删掉后，对应子画布布局不再保留。
 */
const pruneTabDetailTables = (
  tabDetailTables: Record<string, Record<number, any>> | undefined,
  tabTables: Record<string, any>,
  usedTabs: Set<string>,
): Record<string, Record<number, any>> => {
  const src = tabDetailTables || {};
  const next: Record<string, Record<number, any>> = {};
  Object.keys(src).forEach((tabId) => {
    if (!usedTabs.has(tabId)) return;
    // 页签布局可能是标准 sheets 形态，也可能是子画布回传的 parentData 形态，按两种形状统一扫描
    const usedDetails = new Set<number>();
    collectCellDataMaps(tabTables[tabId]).forEach((cellData) => {
      Object.values(cellData).forEach((row: any) => {
        Object.values(row || {}).forEach((cell: any) => {
          const meta = cell?.fieldMeta;
          if (meta?.cellType === 'detailTableMarker') usedDetails.add(Number(meta.detailTable));
        });
      });
    });
    const details = src[tabId] || {};
    const kept: Record<number, any> = {};
    Object.keys(details).forEach((idx) => {
      if (usedDetails.has(Number(idx))) kept[Number(idx)] = details[Number(idx)];
    });
    next[tabId] = kept;
  });
  return next;
};

/**
 * Excel设计器主页面
 * 集成Univer表格、字段面板、属性配置面板
 * 参照 SpreadJS迁移到Univer方案.md 实现字段元数据完整集成
 */
/** 初始化向导：后端字段类型 → Univer 字段控件类型（明细表/主表共用） */
const mapFieldTypeForInit = (f: any): string => {
  // 单一来源：后端字段定义 → 控件类型一律走公共权威映射，不在本页另写编码解释
  const controlType = mapFieldToControlType(f);
  // 画布控件字典中没有 password / odoc 对应项，按公共映射降级为 text
  if (controlType === 'password' || controlType === 'odoc') return 'text';
  return controlType;
};

/** 初始化向导：把样式主色调稀释成浅色底纹 */
const lightenHex = (hex: string | undefined, ratio = 0.75): string => {
  const raw = String(hex || '#2c5282').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return '#eef4fb';
  const blend = (v: number) => Math.round(v + (255 - v) * ratio);
  const r = blend(parseInt(raw.slice(0, 2), 16));
  const g = blend(parseInt(raw.slice(2, 4), 16));
  const b = blend(parseInt(raw.slice(4, 6), 16));
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
};

/** 初始化向导：按栏数生成「窄标签列 + 宽字段列」交替的列宽 */
const buildInitColumnData = (pairsPerRow: number): Record<string, { w: number }> => {
  const data: Record<string, { w: number }> = {};
  for (let i = 0; i < pairsPerRow; i += 1) {
    data[String(i * 2)] = { w: 90 };
    data[String(i * 2 + 1)] = { w: 260 };
  }
  data[String(pairsPerRow * 2)] = { w: 60 };
  return data;
};

/** 初始化向导：为单个明细表生成带标签/字段的 Univer 子画布布局 */
export const buildDetailInitLayout = (fields: any[], detailIdx: number, cfg: any): any => {
  const pairsPerRow = Math.max(1, Number(cfg?.columns) || 2);
  const columns = pairsPerRow * 2;
  const attrs = cfg?.fieldAttrs || {};
  const keyOf = (f: any) => String(f.id || f.fieldId || f.fieldName || '');
  const cellData: Record<string, Record<string, any>> = {};
  // 既有规范 风格：首行合并标题，18pt 居中，无边框
  const detailTitle = `${cfg?.title || '明细表'} - 明细表${detailIdx}`;
  cellData['0'] = {
    '0': {
      v: detailTitle,
      s: { fs: 18, ht: 2, vt: 2, cl: { rgb: '#374d58' } },
    },
  };
  let idx = 0;
  fields.forEach((f) => {
    const attr = attrs[keyOf(f)] || {};
    if (attr.show === false) return;
    const row = Math.floor(idx / pairsPerRow) + 1;
    const labelCol = (idx % pairsPerRow) * 2;
    const fieldCol = labelCol + 1;
    idx += 1;
    const required = !!attr.required;
    const noManual = !!attr.noManual;
    const editable = attr.editable !== false;
    const fieldAttr = required ? 3 : noManual ? 2 : editable ? 2 : 1;
    const label = f.fieldLabel || f.fieldName || '字段';
    const fieldName = f.fieldName || '';
    if (!cellData[String(row)]) cellData[String(row)] = {};
    cellData[String(row)][String(labelCol)] = {
      v: label,
      s: { bg: { rgb: cfg?.styleLabelBg || lightenHex(cfg?.styleColor) } },
      fieldMeta: {
        fieldId: keyOf(f),
        fieldName: `${fieldName}_label`,
        fieldLabel: label,
        fieldType: 'label',
        cellType: 'label',
        detailTable: detailIdx,
        required: false,
        readonly: false,
      },
    };
    cellData[String(row)][String(fieldCol)] = {
      v: `\${${fieldName}}`,
      fieldMeta: {
        fieldId: keyOf(f),
        fieldName,
        fieldLabel: label,
        fieldType: mapFieldTypeForInit(f),
        cellType: 'field',
        detailTable: detailIdx,
        fieldHtmlType: Number(f.fieldHtmlType ?? f.fieldhtmltype ?? 0) || undefined,
        fieldTypeNum: Number(f.fieldType ?? f.fieldtype ?? 0) || undefined,
        browserType: Number(f.browType ?? f.browserType ?? 0) || undefined,
        required,
        readonly: !required && !editable && !noManual,
        fieldAttr,
        onlyShow: noManual && !required,
      },
    };
  });
  return {
    id: `detail_${detailIdx}`,
    name: `明细表${detailIdx}`,
    sheetOrder: ['Sheet1'],
    sheets: {
      Sheet1: {
        id: 'Sheet1',
        name: 'Sheet1',
        cellData,
        rowCount: Math.max(Math.ceil(idx / pairsPerRow) + 21, 100),
        colCount: Math.max(columns + 8, 12),
        columnData: buildInitColumnData(pairsPerRow),
        rowData: { '0': { h: 34 } },
        mergedCells: [{ row: 0, col: 0, rowSpan: 1, colSpan: columns }],
      },
    },
    version: '1.0',
  };
};

/** 初始化向导：一次性生成主表布局（每行两组标签+字段，避免逐格拖放的时序竞争） */
export const buildMainInitLayout = (fields: any[], detailIdxList: number[], cfg: any): any => {
  const pairsPerRow = Math.max(1, Number(cfg?.columns) || 2);
  const columns = pairsPerRow * 2;
  const attrs = cfg?.fieldAttrs || {};
  const keyOf = (f: any) => String(f.id || f.fieldId || f.fieldName || '');
  const title = cfg?.title || '显示模板';
  const cellData: Record<string, Record<string, any>> = {
    '0': {
      '0': { v: title, s: { fs: 18, ht: 2, cl: { rgb: '#374d58' } } },
    },
  };
  const mergedCells: any[] = [{ row: 0, col: 0, rowSpan: 1, colSpan: columns }];
  let idx = 0;
  fields.forEach((f) => {
    const attr = attrs[keyOf(f)] || {};
    if (attr.show === false) return;
    const row = Math.floor(idx / pairsPerRow) + 1;
    const labelCol = (idx % pairsPerRow) * 2;
    const fieldCol = labelCol + 1;
    idx += 1;
    const required = !!attr.required;
    const noManual = !!attr.noManual;
    const editable = attr.editable !== false;
    const fieldAttr = required ? 3 : noManual ? 2 : editable ? 2 : 1;
    const label = f.fieldLabel || f.fieldName || '字段';
    const fieldName = f.fieldName || '';
    if (!cellData[String(row)]) cellData[String(row)] = {};
    cellData[String(row)][String(labelCol)] = {
      v: label,
      s: { bg: { rgb: cfg?.styleLabelBg || lightenHex(cfg?.styleColor) }, ht: 1, vt: 2 },
      fieldMeta: {
        fieldId: keyOf(f),
        fieldName: `${fieldName}_label`,
        fieldLabel: label,
        fieldType: 'label',
        cellType: 'label',
        required: false,
        readonly: false,
      },
    };
    cellData[String(row)][String(fieldCol)] = {
      v: `\${${fieldName}}`,
      s: { bg: { rgb: '#ffffff' }, ht: 2, vt: 2 },
      fieldMeta: {
        fieldId: keyOf(f),
        fieldName,
        fieldLabel: label,
        fieldType: mapFieldTypeForInit(f),
        cellType: 'field',
        fieldHtmlType: Number(f.fieldHtmlType ?? f.fieldhtmltype ?? 0) || undefined,
        fieldTypeNum: Number(f.fieldType ?? f.fieldtype ?? 0) || undefined,
        browserType: Number(f.browType ?? f.browserType ?? 0) || undefined,
        required,
        readonly: !required && !editable && !noManual,
        fieldAttr,
        onlyShow: noManual && !required,
      },
    };
    if (attr.fullRow && columns > fieldCol + 1) {
      mergedCells.push({ row, col: fieldCol, rowSpan: 1, colSpan: columns - fieldCol });
    }
  });
  // 明细表标记：主表结束后空两行，一行一个标记，横跨四列
  detailIdxList.forEach((dt, markerIdx) => {
    const row = Math.floor(idx / pairsPerRow) + 4 + markerIdx;
    if (!cellData[String(row)]) cellData[String(row)] = {};
    mergedCells.push({ row, col: 0, rowSpan: 1, colSpan: columns });
    cellData[String(row)]['0'] = {
      v: `明细表${dt}`,
      s: { bg: { rgb: cfg?.styleLabelBg || '#f8f8f8' }, ht: 1, vt: 2 },
      fieldMeta: {
        fieldId: `detailMarker_${dt}`,
        fieldName: '',
        fieldLabel: `明细表${dt}`,
        fieldType: 'label',
        cellType: 'detailTableMarker',
        detailTable: dt,
        required: false,
        readonly: false,
      },
    };
  });

  return {
    id: `main_${cfg?.title || 'init'}`,
    name: title,
    sheetOrder: ['Sheet1'],
    sheets: {
      Sheet1: {
        id: 'Sheet1',
        name: 'Sheet1',
        cellData,
        rowCount: Math.max(Math.floor(idx / pairsPerRow) + 4 + detailIdxList.length + 21, 100),
        colCount: 12,
        columnData: buildInitColumnData(pairsPerRow),
        rowData: { '0': { h: 34 } },
        mergedCells,
      },
    },
    version: '1.0',
  };
};

export interface ExcelDesignProps {
  /** 表单ID（字符串，避免大整数精度丢失）。不传则回退读 URL ?formId= */
  formId?: string;
  /** 表单名称（仅用于标题/提示展示） */
  formName?: string;
  /** 绑定的流程节点 Key（空=表单级通用）。传了即按节点隔离布局 */
  nodeKey?: string;
  /** 内嵌模式：用于弹窗/抽屉内渲染，去掉外层 PageContainer 外壳并撑满父容器 */
  embedded?: boolean;
  /** 字段白名单（来自字段权限配置）：只展示这些字段；不传显示全部 */
  allowedFieldIds?: string[];
  /** 受控布局类型；传入后由外层页签控制 */
  layoutType?: number;
  /** 隐藏画布内部的布局类型下拉（外层已提供页签时传 true） */
  hideLayoutTypeSelect?: boolean;
  /**
   * 空布局初始化配置（来自「显示模板 → 初始化」向导）：
   * mode / columns / styleId / styleName / 每字段显示与属性（含独占一行）。
   * 已有字段的布局不会重复写入。
   */
  autoInitConfig?: any;
  /** 兼容旧调用：无配置时按两列简单初始化全部字段 */
  autoInitAllFields?: boolean;
  /** 已由宿主生成好的完整布局（含 detailTables），传入后设计器直接加载，不再异步拉空布局 */
  initialLayoutData?: any;
  /**
   * 把「保存」能力回传给宿主（供弹窗底部「保存」按钮调用）。
   * 这样保存入口不依赖 Univer 原生 ribbon 的注册时序，弹窗里一定有可用的保存。
   */
  onReady?: (api: { save: (options?: { silent?: boolean }) => Promise<boolean> }) => void;
  /** 布局保存成功后回调（ribbon / 弹窗底部按钮 / 代码块保存共用 handleSave，均会触发）：
   *  宿主用它做「布局必填 → 节点 BPMN 字段权限」联动 */
  onSaved?: () => void;
}

const ExcelDesignContent: React.FC<ExcelDesignProps> = (props) => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const formId = props.formId ?? searchParams.get('formId') ?? undefined;
  const explicitFormName = props.formName ?? searchParams.get('formName') ?? '';
  const [formName, setFormName] = useState(
    explicitFormName || (formId ? `表单${formId}` : ''),
  );
  const nodeKey = props.nodeKey ?? searchParams.get('nodeKey') ?? undefined;

  // 只传 formId 时从表单定义补真实名称，预览页标题才能显示「集团部门收文」而非「表单7」
  useEffect(() => {
    if (explicitFormName || !formId) return undefined;
    let cancelled = false;
    formApi
      .getById(String(formId))
      .then((res: any) => {
        const name = res?.formName || res?.data?.formName;
        if (!cancelled && name) setFormName(String(name));
      })
      .catch(() => {
        // 名称只影响展示，失败时保留默认「表单N」
      });
    return () => {
      cancelled = true;
    };
  }, [formId, explicitFormName]);
  const { message } = App.useApp();

  // 字段权限白名单：传入时，主表/明细表选项都必须按此收敛
  const allowedFieldIdSet = useMemo(
    () => props.allowedFieldIds?.length ? new Set(props.allowedFieldIds.map(String)) : null,
    [(props.allowedFieldIds || []).join(',')],
  );
  const isFieldAllowed = (f: any) => !allowedFieldIdSet || allowedFieldIdSet.has(String(f?.id));

  /** 递归清理布局中的非白名单字段单元格（兼容 sheets / parentData / detailTables / tabTables） */
  const filterLayoutByAllowedFields = (node: any): any => {
    if (!allowedFieldIdSet || !node || typeof node !== 'object') return node;
    Object.keys(node).forEach((key) => {
      const value = node[key];
      if (!value || typeof value !== 'object') return;
      if (key === 'cellData') {
        Object.keys(value).forEach((rk) => {
          const row = value[rk];
          if (!row || typeof row !== 'object') return;
          Object.keys(row).forEach((ck) => {
            const cell = row[ck];
            const meta = cell?.fieldMeta;
            const fieldId = meta?.fieldId ?? meta?.id ?? meta?.fieldid;
            if (fieldId != null && String(fieldId) !== '' && !allowedFieldIdSet.has(String(fieldId))) {
              delete row[ck];
            }
          });
        });
      }
      filterLayoutByAllowedFields(value);
    });
    return node;
  };

  const [selectedField, setSelectedField] = useState<any>(null);
  // 字段面板的完整字段定义（autoInitAllFields 时按面板顺序批量写入 Univer）
  const [fieldDefs, setFieldDefs] = useState<any[]>([]);
  // 表单字段选项（供「属性面板 → 合计字段选择器」使用：合计字段需指定对哪个字段求和）
  const [fieldOptions, setFieldOptions] = useState<{ label: string; value: string; scope?: string }[]>([]);
  // 「插入公式」既有规范 风格弹框状态：坐标 + 回显值；由网格桥接事件打开
  // list = 公式列表（一格多公式，index 0 = 主公式）
  const [formulaDialog, setFormulaDialog] = useState<{
    row: number; col: number; expr: string; cfg: any; list?: FormulaConfig[];
    /** 公式真正所在的画布 API：跨画布编辑目标字段时写回原画布 */
    targetGridApi?: any;
  } | null>(null);
  const [formulaFields, setFormulaFields] = useState<FormulaDataField[]>([]);
  // 「选择单元格」回填引用（列字母 + 行号，如 B3）
  const [formulaPickedRef, setFormulaPickedRef] = useState<string | null>(null);
  const [formulaPickingHidden, setFormulaPickingHidden] = useState(false);
  const formulaPickingRef = useRef(false);
  // 自定义函数（从后端 workflow_formula 加载），供公式弹框函数面板合并展示
  const [customFunctions, setCustomFunctions] = useState<CustomFormula[]>([]);
  const [customFuncManagerOpen, setCustomFuncManagerOpen] = useState(false);

  const loadCustomFunctions = useCallback(async () => {
    if (!formId) return;
    try {
      const data = await customFormulaApi.list(String(formId));
      setCustomFunctions(Array.isArray(data) ? data : []);
    } catch {
      // 后端表未就绪时不阻断设计器：函数面板仅显示内置函数
      setCustomFunctions([]);
    }
  }, [formId]);

  useEffect(() => {
    loadCustomFunctions();
  }, [loadCustomFunctions]);

  useEffect(() => {
    if (!formId) {
      setFieldDefs([]);
      setFieldOptions([]);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const list: any = await fieldDefinitionApi.getByFormId(String(formId));
        const arr = Array.isArray(list) ? list : list?.records || [];
        if (!alive) return;
        // 与 FieldPalette 同口径：过滤已删除字段 + 字段权限白名单
        const allowed = arr.filter((f: any) => {
          const deletedFlag = f.isDeleted !== undefined ? f.isDeleted : f.is_deleted;
          if (deletedFlag === 1 || f.status === -1) return false;
          return isFieldAllowed(f);
        });
        setFieldDefs(allowed);
        // 目标字段按 fieldName 去重：同一字段在多个明细表里会重复返回，
        // 下拉里出现多条相同项；同名字段优先保留主表字段。
        const isMain = (f: any) => Number(f?.detailTable ?? 0) <= 0 || Number(f?.isMain ?? 0) === 1;
        const dedupedForOptions = [...allowed].sort((a: any, b: any) => {
          const ma = isMain(a) ? 0 : 1;
          const mb = isMain(b) ? 0 : 1;
          if (ma !== mb) return ma - mb;
          return Number(a?.fieldOrder ?? 0) - Number(b?.fieldOrder ?? 0);
        });
        const seenOptions = new Set<string>();
        const options: { label: string; value: string; scope: string }[] = [];
        dedupedForOptions.forEach((f: any) => {
          const value = String(f?.fieldName || '');
          if (!value) return;
          const detailIdx = Number(f?.detailTable ?? 0);
          const main = isMain(f);
          const scopeKey = main ? 'main' : `dt${detailIdx}`;
          const scope = main ? '[主表] ' : `[明细表${detailIdx > 0 ? detailIdx : ''}] `;
          // 同一作用域内同名字段只保留一条；主表/明细表同名字段保留并用前缀区分
          const dedupeKey = `${scopeKey}:${value}`;
          if (seenOptions.has(dedupeKey)) return;
          seenOptions.add(dedupeKey);
          options.push({ label: `${scope}${f.fieldLabel || f.fieldName}（${value}）`, value, scope: scopeKey });
        });
        setFieldOptions(options);
      } catch (e) {
        if (alive) {
          setFieldDefs([]);
          setFieldOptions([]);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [formId, allowedFieldIdSet]);
  const [layoutData, setLayoutData] = useState<any>({});
  // 镜像 ref：在异步回调里读取最新的 layoutData，避免闭包捕获到初始空对象
  const layoutDataRef = useRef(layoutData);
  layoutDataRef.current = layoutData;
  // 布局类型（本项目自有值：0=编辑(默认，亦承载新建) 1=显示 3=监控 4=打印）
  //
  // ⚠️ 与既有规范 layouttype（0显示 1新建 2编辑 3监控 4打印）不是同一套编码：
  //    同为「0」时，本项目是「编辑」、既有规范 是「显示」，语义相反。
  //    后端互转统一走 utils.LegacyLayoutTypeMapper；此处 UI 与接口均使用自有值，避免歧义。
  const [innerLayoutType, setLayoutType] = useState<number>(props.layoutType ?? 0);
  const layoutType = props.layoutType ?? innerLayoutType;
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [pendingField, setPendingField] = useState<any>(null);
  const [hoveredField, setHoveredField] = useState<any>(null);

  // ── 布局级代码块：整份表单一份可执行脚本 ──
  // 按：代码块是布局级（按 layoutid 取整表一份 script），不占用单元格；
  // 预览/表单加载时统一注入 DOM 执行（见 utils/runLayoutScript.ts 的 #layoutScriptHost）。
  // 持久化复用后端已有字段 form_layout.layout_config（JSON：{ script }），无需改后端。
  const [layoutScript, setLayoutScript] = useState<string>('');
  // 镜像 ref：保存/预览等异步回调里读取最新值，避免闭包捕获到旧值
  const layoutScriptRef = useRef<string>('');
  const updateLayoutScript = useCallback((script: string) => {
    layoutScriptRef.current = script;
    setLayoutScript(script);
  }, []);

  // ──────────────────────────────────────────────
  // 明细表「标记 + 子画布」模型（按formmode/exceldesign）：
  // - detailLayouts：各明细表独立的 Excel 布局（随主布局 detailTables[idx] 一并持久化）
  // - editingDetail：当前打开编辑的明细表序号（null=在主画布）
  // - detailTableOptions：本表单拥有的明细表序号（用于「插入明细表」下拉）
  // ──────────────────────────────────────────────
  const [detailLayouts, setDetailLayouts] = useState<Record<number, any>>({});
  const detailInitDoneRef = useRef('');
  const initialLayoutAppliedRef = useRef(false);
  const [editingDetail, setEditingDetail] = useState<number | null>(null);
  const [detailTableOptions, setDetailTableOptions] = useState<{ idx: number; count: number }[]>([]);
  // 主表中已插入标记的明细表序号（用于「插入明细表」下拉 / ribbon「明细表」页签置灰，避免重复插入）
  const usedDetailSet = useMemo(() => collectUsedDetailTables(layoutData), [layoutData]);
  useEffect(() => {
    setUsedDetailTables(usedDetailSet);
  }, [usedDetailSet]);

  // 初始化向导：为每个明细表生成独立的子画布布局（标签 + 字段），随主布局的 detailTables 持久化。
  // 已有明细布局不覆盖，避免重复初始化抹掉用户手工排好的明细表。
  useEffect(() => {
    if (props.initialLayoutData) return;
    if (!props.autoInitConfig || !fieldDefs.length || loading) return;
    const cfg = props.autoInitConfig;
    const sig = `${formId || ''}|${nodeKey || ''}|${JSON.stringify(cfg)}`;
    if (detailInitDoneRef.current === sig) return;

    const grouped = new Map<number, any[]>();
    fieldDefs.forEach((f: any) => {
      const dt = Number(f.detailTable ?? f.detailtable ?? 0);
      if (dt > 0) {
        if (!grouped.has(dt)) grouped.set(dt, []);
        grouped.get(dt)!.push(f);
      }
    });
    detailInitDoneRef.current = sig;

    const next = { ...detailLayouts };
    grouped.forEach((list, dt) => {
      if (next[dt]) return;
      next[dt] = buildDetailInitLayout(list, dt, cfg);
    });

    const keyOf = (f: any) => String(f.id || f.fieldId || f.fieldName || '');
    const mainFields = fieldDefs.filter((f: any) => {
      const dt = Number(f.detailTable ?? f.detailtable ?? 0);
      return dt <= 0 && cfg?.fieldAttrs?.[keyOf(f)]?.show !== false;
    });
    const hasMainFields = collectCellDataMaps(layoutData).some((cd: any) =>
      Object.values(cd || {}).some((row: any) =>
        Object.values(row || {}).some((cell: any) => !!cell?.fieldMeta),
      ),
    );
    const detailIdxList = Array.from(grouped.keys()).sort((a, b) => a - b);
    const mainLayout = hasMainFields ? null : buildMainInitLayout(mainFields, detailIdxList, cfg);
    console.log('[AutoInitDetail] 主表/明细表布局已生成:', {
      main: !hasMainFields,
      details: Array.from(grouped.keys()),
    });
    setDetailLayouts(next);
    setLayoutData((prev: any) => ({ ...(mainLayout || prev), detailTables: next }));
  }, [props.autoInitConfig, fieldDefs, loading, formId, nodeKey, detailLayouts, layoutData]);

  // 主画布 UniverExcelGrid 的 window API 引用：打开明细子画布时会被子实例覆盖，
  // 关闭子画布后据此恢复，避免主画布拖放/操作失效。
  const mainGridApiRef = useRef<any>(null);
  // 打开明细子画布时所在的父画布（主画布或某个页签画布），关闭时还原
  const detailParentApiRef = useRef<any>(null);
  // 每个明细表序号对应的「布局变更回调」稳定实例（避免子画布因 onLayoutChange 变化而反复重建 Univer）
  const detailLayoutChangeRef = useRef<Record<number, (data: any) => void>>({});
  const getDetailLayoutChange = (idx: number) => {
    if (!detailLayoutChangeRef.current[idx]) {
      detailLayoutChangeRef.current[idx] = (data: any) => {
        setDetailLayouts((prev) => ({ ...prev, [idx]: data }));
        setLayoutData((prev: any) => ({
          ...prev,
          detailTables: { ...(prev.detailTables || {}), [idx]: data },
        }));
      };
    }
    return detailLayoutChangeRef.current[idx];
  };

  // ──────────────────────────────────────────────
  // 标签页（既有规范 etype 12）：主表单元格挂 tab 容器，**每个页签一张独立 Excel 布局**
  //   - tabEditor：正在编辑的标签页单元格（row/col）+ 页签组配置
  //   - editingTabId：正在编辑「内容」的页签 id（null = 只看页签条）
  //   - tabLayouts：各页签独立布局（随主布局 tabTables 一并持久化）
  // 交互按：双击标签页单元格 → 展开页签编辑面；「+」新增页签 = 新建一张独立表；
  //   页签右键菜单：重命名 / 删除 / 设为默认 / 前移后移 / 移至最前最后。
  // ──────────────────────────────────────────────
  const [tabEditor, setTabEditor] = useState<{
    row: number;
    col: number;
    group: TabGroupConfig;
  } | null>(null);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  // 页签画布重建版本号：清空页签内容后 +1，强制子画布重新挂载为空表
  const [tabCanvasVersion, setTabCanvasVersion] = useState(0);
  const [tabLayouts, setTabLayouts] = useState<Record<string, any>>({});
  // 每个页签自己的明细表子画布布局：tabDetailLayouts[tabId][明细表序号]
  const [tabDetailLayouts, setTabDetailLayouts] = useState<Record<string, Record<number, any>>>({});
  // 明细子画布归属：null=主表，字符串=某个页签（决定用哪一套 detailTables）
  const [detailOwnerTabId, setDetailOwnerTabId] = useState<string | null>(null);
  // 双击「非标签页元素格」打开的属性编辑弹窗：坐标 + 元素类型定义 + 当前配置
  const [elementEditor, setElementEditor] = useState<{
    row: number;
    col: number;
    def: InsertDef | null;
    values: Record<string, any>;
  } | null>(null);
  // 每个页签的「布局变更回调」稳定实例（避免子画布因 onLayoutChange 变化而反复重建 Univer）
  const tabLayoutChangeRef = useRef<Record<string, (data: any) => void>>({});
  // 清空页签后的短暂屏蔽窗口：挡住旧画布卸载时的异步回写，否则旧内容会覆盖空布局
  const tabClearAtRef = useRef<Record<string, number>>({});
  const isTabClearGuardActive = (tabId: string) =>
    Date.now() - (tabClearAtRef.current[tabId] || 0) < 1200;
  // 画布版本号镜像：旧版本实例卸载时的异步回写直接丢弃（比时间窗更确定）
  const tabCanvasVersionRef = useRef(tabCanvasVersion);
  tabCanvasVersionRef.current = tabCanvasVersion;
  const getTabLayoutChange = (tabId: string, version: number) => {
    const refKey = `${tabId}_${version}`;
    if (!tabLayoutChangeRef.current[refKey]) {
      tabLayoutChangeRef.current[refKey] = (data: any) => {
        if (version !== tabCanvasVersionRef.current || isTabClearGuardActive(tabId)) return;
        setTabLayouts((prev) => ({ ...prev, [tabId]: data }));
        setLayoutData((prev: any) => ({
          ...prev,
          tabTables: { ...((prev as any).tabTables || {}), [tabId]: data },
        }));
      };
    }
    return tabLayoutChangeRef.current[refKey];
  };
  // 页签明细子画布的布局回调同样保持稳定实例，避免每次父级渲染都重建子画布 Univer。
  // 与页签主画布一致：只写 tabDetailLayouts，不直接 setLayoutData（避免主画布整表重载丢元数据）。
  const tabDetailLayoutChangeRef = useRef<Record<string, (idx: number, data: any) => void>>({});
  const getTabDetailLayoutChange = (tabId: string, version: number) => {
    const refKey = `${tabId}_${version}`;
    if (!tabDetailLayoutChangeRef.current[refKey]) {
      tabDetailLayoutChangeRef.current[refKey] = (idx: number, data: any) => {
        if (version !== tabCanvasVersionRef.current || isTabClearGuardActive(tabId)) return;
        setTabDetailLayouts((prev) => ({
          ...prev,
          [tabId]: { ...(prev[tabId] || {}), [idx]: data },
        }));
      };
    }
    return tabDetailLayoutChangeRef.current[refKey];
  };

  /** 读主表某单元格上的标签页元素配置 */
  const readTabCellConfig = useCallback(
    (row: number, col: number, sourceGrid?: any): Record<string, any> | null => {
      // 必须优先读「发出双击的画布实例」，不能拿可能过期的 mainGridApiRef：
      // 否则该格已被清空，旧实例仍返回元素元数据，导致双击继续弹框。
      const grid: any = sourceGrid || mainGridApiRef.current || (window as any).univerExcelGrid;
      if (typeof grid?.getCellFieldMeta === 'function') {
        const liveMeta: any = grid.getCellFieldMeta(row, col);
        if (liveMeta?.cellType === 'element' && liveMeta?.elementType === 'tab') return liveMeta.elementConfig || {};
        // 实时网格是权威：格子已被清掉就不能再从旧 layoutData 里把元素配置读回来弹框
        return null;
      }
      // 仅在网格 API 尚未就绪时才回退读 layoutData（如首次加载竞态）
      for (const cellData of collectCellDataMaps(layoutData)) {
        const meta = cellData?.[String(row)]?.[String(col)]?.fieldMeta;
        if (meta?.cellType === 'element' && meta?.elementType === 'tab') return meta.elementConfig || {};
      }
      return null;
    },
    [layoutData],
  );

  /** 双击单元格（按`spread.bind(CellDoubleClick)`）：标签页单元格 → 打开页签编辑面 */
  const handleCellDoubleClick = useCallback(
    (row: number, col: number, sourceGrid?: any) => {
      const raw = readTabCellConfig(row, col, sourceGrid);
      if (!raw) {
        // 非标签页格：元素格按类型分流——
        // 可内联编辑元素（note/detailTitle/detailTail/sumName/serialNum/barcode）
        // 直接在单元格上改内容，双击不弹配置框，避免与 Univer 编辑态冲突；
        // 配置型元素（link/text/multilang/图片/Iframe/门户等）双击打开属性编辑弹窗。
        const grid: any = sourceGrid || mainGridApiRef.current || (window as any).univerExcelGrid;
        // 标签格不承载值/公式：即使历史布局里残留公式配置，也不从标签格打开公式弹框
        const cellMeta: any = grid?.getCellFieldMeta?.(row, col);
        if (cellMeta?.cellType === 'label') {
          message.warning('标签格不能配置公式，请选择字段格或普通单元格。');
          return;
        }
        // 公式格：按双击公式格打开「插入公式」弹框，回显表达式与配置。
        // 目标字段格本身没有配置时，按字段名反查真正承载配置的公式格（保存仍写回原格）。
        // 走事件桥接而非直接调回调，避免本回调（定义在弹框 handler 之前）出现 TDZ 依赖。
        const ownCfg = grid?.getCellFormulaCfg?.(row, col);
        const fieldName = cellMeta?.cellType === 'field' ? String(cellMeta.fieldName || '') : '';
        const foundCfg = !ownCfg && fieldName
          ? (grid?.findFormulaCfgByFieldName?.(fieldName)
            || grid?.findFormulaCfgAcrossCanvases?.(fieldName))
          : null;
        const cfgPos = ownCfg ? { row, col, cur: ownCfg } : foundCfg;
        if (cfgPos) {
          const cfgRow = cfgPos.row ?? row;
          const cfgCol = cfgPos.col ?? col;
          (window as any).__excelFormulaCellPos = { row: cfgRow, col: cfgCol };
          window.dispatchEvent(new CustomEvent('excel-formula-dialog-open', {
            detail: {
              row: cfgRow,
              col: cfgCol,
              expr: cfgPos.cur?.expr,
              cfg: cfgPos.cur?.cfg,
              list: cfgPos.cur?.list,
              targetGridApi: cfgPos.gridApi,
            },
          }));
          return;
        }
        const meta: any = grid?.getCellFieldMeta?.(row, col);
        const inlineEditable = isElementInlineEditable(String(meta?.elementType || ''));
        if (meta && meta.cellType === 'element' && meta.elementType !== 'tab' && !inlineEditable) {
          const def = INSERT_DEFS.find((d) => d.key === meta.elementType) || null;
          if (def) {
            setElementEditor({
              row,
              col,
              def,
              values: normalizeElementConfig(meta.elementType, meta.elementConfig || {}),
            });
          } else {
            message.info(`该元素「${meta.elementType}」暂无可编辑配置`);
          }
        }
        return;
      }
      // 记下主画布 API：页签子画布会覆盖 window.univerExcelGrid，写回配置须用主画布实例
      mainGridApiRef.current = (window as any).univerExcelGrid;
      const parsed = parseTabGroup(raw);
      if (parsed) {
        // 每个页签都是一张独立 Excel 布局：补齐缺失的页签布局槽位（既有规范 etables.tab_N）
        setTabLayouts((prev) => {
          const next = { ...prev };
          let changed = false;
          parsed.tabs.forEach((t) => {
            if (!next[t.id]) {
              next[t.id] = {};
              changed = true;
            }
          });
          return changed ? next : prev;
        });
        setTabEditor({ row, col, group: parsed });
        // 双击直接打开默认页签的独立 Excel 画布（无需再点「编辑内容」）
        setEditingTabId(parsed.tabs[Math.min(parsed.defShow, parsed.tabs.length - 1)]?.id || null);
        return;
      }
      // 旧版「行区间」方案 → 迁移为 既有规范 页签容器（每页一张独立 Excel 布局）
      const legacy = String(raw.tabs || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const names = legacy.length ? legacy : ['标签页1'];
      const styleId = Number(raw.styleid);
      const group: TabGroupConfig = {
        containerName: String(raw.name || '标签页'),
        styleId: Number.isFinite(styleId) ? Math.trunc(styleId) : -1,
        defShow: 0,
        areaHeight: '1',
        tabs: names.map((n, i) => ({ id: `tab_${i + 1}`, name: n })),
        custom: {},
      };
      setTabLayouts((prev) => {
        const next = { ...prev };
        group.tabs.forEach((t) => {
          if (!next[t.id]) next[t.id] = {};
        });
        return next;
      });
      setTabEditor({ row, col, group });
      // 旧版布局同样双击直达子页签 Excel 画布
      setEditingTabId(group.tabs[0]?.id || null);
    },
    [readTabCellConfig],
  );

  /** 双击元素格弹窗「确定」：把编辑后的配置回写到该元素格（与 insertElement 同源 cellType='element'） */
  const submitElementEdit = useCallback(() => {
    if (!elementEditor) return;
    const api = mainGridApiRef.current || (window as any).univerExcelGrid;
    if (api && typeof api.setElementConfig === 'function') {
      api.setElementConfig(elementEditor.row, elementEditor.col, elementEditor.values);
    } else {
      message.warning('设计器尚未就绪，请稍候再试');
    }
    setElementEditor(null);
  }, [elementEditor, message]);

  /**
   * 合并页签独立布局的两个来源：
   *  - layoutData.tabTables：随主布局一起被 handleLayoutChange 保留/覆盖
   *  - tabLayouts：页签子画布 onLayoutChange 的直接落点（更新更及时）
   * tabLayouts 优先，避免「layoutData.tabTables 还是空对象导致 || 回退失效」。
   */
  const getMergedTabTables = useCallback((): Record<string, any> => {
    const fromLayout = (layoutDataRef.current && (layoutDataRef.current as any).tabTables) || {};
    return { ...fromLayout, ...(tabLayouts || {}) };
  }, [tabLayouts]);

  /** 页签独立明细表的合并来源：布局里持久化的 tabDetailTables + 子画布最新回调 tabDetailLayouts */
  const getMergedTabDetailTables = useCallback((): Record<string, Record<number, any>> => {
    const fromLayout = (layoutDataRef.current && (layoutDataRef.current as any).tabDetailTables) || {};
    const merged: Record<string, Record<number, any>> = { ...fromLayout };
    Object.keys(tabDetailLayouts || {}).forEach((tabId) => {
      merged[tabId] = { ...(fromLayout[tabId] || {}), ...(tabDetailLayouts[tabId] || {}) };
    });
    return merged;
  }, [tabDetailLayouts]);

  /** 页签组配置写回单元格（整体替换，避免删页签后残留 order_N 复活） */
  const writeTabGroup = useCallback((row: number, col: number, group: TabGroupConfig) => {
    const api = mainGridApiRef.current || (window as any).univerExcelGrid;
    if (!api || typeof api.setElementConfig !== 'function') {
      message.warning('设计器尚未就绪，请稍候再试');
      return;
    }
    api.setElementConfig(row, col, buildTabGroupConfig(group), true);
    setTabEditor((prev) => (prev ? { ...prev, group } : prev));
  }, [message]);

  const updateTabGroup = useCallback(
    (next: TabGroupConfig) => {
      if (!tabEditor) return;
      writeTabGroup(tabEditor.row, tabEditor.col, next);
    },
    [tabEditor, writeTabGroup],
  );

  /** 按当前表单字段生成一套页签独立布局：主表字段 + 明细表标记 + 各明细表子画布 */
  const buildTabInitLayouts = useCallback((cfg: any) => {
    const keyOf = (f: any) => String(f.id || f.fieldId || f.fieldName || '');
    const grouped = new Map<number, any[]>();
    fieldDefs.forEach((f: any) => {
      const dt = Number(f.detailTable ?? f.detailtable ?? 0);
      if (dt > 0) {
        if (!grouped.has(dt)) grouped.set(dt, []);
        grouped.get(dt)!.push(f);
      }
    });
    const mainFields = fieldDefs.filter((f: any) => {
      const dt = Number(f.detailTable ?? f.detailtable ?? 0);
      return dt <= 0 && cfg?.fieldAttrs?.[keyOf(f)]?.show !== false;
    });
    const detailIdxList = Array.from(grouped.keys()).sort((a, b) => a - b);
    const details: Record<number, any> = {};
    grouped.forEach((list, dt) => {
      details[dt] = buildDetailInitLayout(list, dt, cfg);
    });
    return { main: buildMainInitLayout(mainFields, detailIdxList, cfg), details };
  }, [fieldDefs]);

  /** 无向导配置时按「两列 + 全部字段」兜底，仅用于手动初始化 */
  const tabInitConfig = useCallback(() => props.autoInitConfig || (fieldDefs.length
    ? { title: `${formName || '表单'}显示模板`, columns: 2, fieldAttrs: {} }
    : null), [props.autoInitConfig, fieldDefs, formName]);

  /** 新增标签页 = 新建一套「空白」的独立主表 + 明细表布局（按append_SingleTab + etables[tab_N]） */
  const handleAddTab = useCallback(() => {
    if (!tabEditor) return;
    const id = nextTabId(tabEditor.group.tabs.map((t) => t.id));
    // 默认清空：只建空布局槽位，字段由用户自行拖入；不在这里 setLayoutData，避免整表重载丢元数据。
    setTabLayouts((prev) => ({ ...prev, [id]: {} }));
    setTabDetailLayouts((prev) => ({ ...prev, [id]: {} }));
    updateTabGroup({
      ...tabEditor.group,
      tabs: [...tabEditor.group.tabs, { id, name: `标签页${tabEditor.group.tabs.length + 1}` }],
    });
    // 立即切到新页签的空白画布，避免继续显示上一个页签的旧内容
    setEditingTabId(id);
    setTabCanvasVersion((v) => v + 1);
  }, [tabEditor, updateTabGroup]);

  /** 初始化已有（空白）页签的主表与明细表内容 */
  const handleInitTabContent = useCallback(() => {
    const tabId = editingTabId || tabEditor?.group.tabs[Math.min(tabEditor.group.defShow, tabEditor.group.tabs.length - 1)]?.id;
    if (!tabId) {
      message.warning('请先双击标签页单元格进入页签编辑');
      return;
    }
    const cfg = tabInitConfig();
    if (!cfg || !fieldDefs.length) {
      message.warning('暂无字段定义，无法初始化页签内容');
      return;
    }
    const { main, details } = buildTabInitLayouts(cfg);
    // 与清空同理：挡住重挂载瞬间旧实例的空布局回写
    tabClearAtRef.current[tabId] = Date.now();
    setTabLayouts((prev) => ({ ...prev, [tabId]: main }));
    setTabDetailLayouts((prev) => ({ ...prev, [tabId]: details }));
    setEditingTabId(tabId);
    setTabCanvasVersion((v) => v + 1);
    message.success('已初始化当前页签的主表与明细表');
  }, [editingTabId, tabEditor, tabInitConfig, fieldDefs, buildTabInitLayouts, message]);

  /** 清空当前页签的主表与明细表内容（包括公式配置），强制重建为空白画布 */
  const handleClearTabContent = useCallback(() => {
    const tabId = editingTabId || tabEditor?.group.tabs[Math.min(tabEditor.group.defShow, tabEditor.group.tabs.length - 1)]?.id;
    if (!tabId) {
      message.warning('请先双击标签页单元格进入页签编辑');
      return;
    }
    // 先打开保护窗口，再清空；旧画布卸载时的异步回写会被忽略
    tabClearAtRef.current[tabId] = Date.now();
    setTabLayouts((prev) => ({ ...prev, [tabId]: {} }));
    setTabDetailLayouts((prev) => ({ ...prev, [tabId]: {} }));
    // 清空布局槽位后触发子画布重挂载，否则空对象不会触发 reload，旧内容会残留
    setTabCanvasVersion((v) => v + 1);
    setEditingTabId(tabId);
    message.success('已清空当前页签的主表与明细表');
  }, [editingTabId, tabEditor, message]);

  const handleRenameTab = useCallback(
    (index: number, name: string) => {
      if (!tabEditor) return;
      const tabs = tabEditor.group.tabs.map((t, i) => (i === index ? { ...t, name } : t));
      updateTabGroup({ ...tabEditor.group, tabs });
    },
    [tabEditor, updateTabGroup],
  );

  const handleDeleteTab = useCallback(
    (index: number) => {
      if (!tabEditor) return;
      const target = tabEditor.group.tabs[index];
      if (!target) return;
      const tabs = tabEditor.group.tabs.filter((_, i) => i !== index);
      // 级联清理该页签的独立布局，避免孤儿页签（内容还在但页签没了）
      setTabLayouts((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      // 页签自己的明细表布局一并清理
      setTabDetailLayouts((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      setLayoutData((prev: any) => {
        const tt = { ...((prev as any).tabTables || {}) };
        delete tt[target.id];
        return { ...prev, tabTables: tt } as any;
      });
      if (editingTabId === target.id) setEditingTabId(null);
      updateTabGroup({
        ...tabEditor.group,
        tabs,
        defShow: Math.min(tabEditor.group.defShow, Math.max(0, tabs.length - 1)),
      });
    },
    [tabEditor, editingTabId, updateTabGroup],
  );

  const handleSetDefaultTab = useCallback(
    (index: number) => {
      if (!tabEditor) return;
      updateTabGroup({ ...tabEditor.group, defShow: index });
    },
    [tabEditor, updateTabGroup],
  );

  /** 排序：默认页序号随页签一起移动 */
  const handleMoveTab = useCallback(
    (from: number, to: number) => {
      if (!tabEditor) return;
      const tabs = [...tabEditor.group.tabs];
      if (from < 0 || from >= tabs.length || to < 0 || to >= tabs.length || from === to) return;
      const [moved] = tabs.splice(from, 1);
      tabs.splice(to, 0, moved);
      let defShow = tabEditor.group.defShow;
      if (defShow === from) defShow = to;
      else if (from < defShow && to >= defShow) defShow -= 1;
      else if (from > defShow && to <= defShow) defShow += 1;
      updateTabGroup({ ...tabEditor.group, tabs, defShow });
    },
    [tabEditor, updateTabGroup],
  );

  /** 关闭页签编辑面：恢复主画布 API */
  const closeTabEditor = useCallback(() => {
    setEditingTabId(null);
    setTabEditor(null);
    if (mainGridApiRef.current) {
      (window as any).univerExcelGrid = mainGridApiRef.current;
    }
  }, []);

  // 预览弹窗状态
  const [previewVisible, setPreviewVisible] = useState<boolean>(false);
  const [previewData, setPreviewData] = useState<any>(null);
  // 左侧固定表单效果预览：只在右侧操作完成后取一次快照；PC/手机切换不重复取快照
  const [previewPanelCollapsed, setPreviewPanelCollapsed] = useState<boolean>(() => {
    try { return sessionStorage.getItem('excelDesignerAreaPreviewCollapsed') === '1'; } catch { return false; }
  });
  const [previewPanelData, setPreviewPanelData] = useState<any>(null);

  // 字段属性状态
  const [fieldAttr, setFieldAttr] = useState<'hidden' | 'readonly' | 'editable' | 'required' | null>(null);
  // 「禁止手工编辑」开关状态（仅 可编辑/必填 字段可设）
  const [onlyShowActive, setOnlyShowActive] = useState(false);
  // 属性按钮是否禁用：选中无字段元数据的单元格时禁用（参照 既有规范 controlOperLimits）
  const [fieldAttrDisabled, setFieldAttrDisabled] = useState(false);

  // ──────────────────────────────────────────────
  // 字段属性操作（参照 既有规范 excel 设计器）- 供工具栏按钮使用
  // ──────────────────────────────────────────────
  const handleFieldAttrChange = useCallback((attr: 'hidden' | 'readonly' | 'editable' | 'required') => {
    const univerGrid = (window as any).univerExcelGrid;
    if (!univerGrid) {
      return;
    }

    const selection = univerGrid.getSelection?.() || univerGrid.getContextCell?.();
    if (!selection) {
      return;
    }

    const attrValue = attr === 'hidden' ? 0 : attr === 'readonly' ? 1 : attr === 'editable' ? 2 : 3;
    univerGrid.setFieldAttr?.(selection.row, selection.col, attrValue);
    setFieldAttr(attr);
    if (attrValue !== 2 && attrValue !== 3) setOnlyShowActive(false);
  }, []);

  // 切换「禁止手工编辑」（仅 可编辑/必填 字段可设）
  const handleFieldOnlyShowToggle = useCallback((on: boolean) => {
    const univerGrid = (window as any).univerExcelGrid;
    if (!univerGrid) return;
    const selection = univerGrid.getSelection?.() || univerGrid.getContextCell?.();
    if (!selection) return;
    univerGrid.setFieldOnlyShow?.(selection.row, selection.col, on);
    setOnlyShowActive(on);
  }, []);

  // 公式格配置变更（目标字段 / 触发时机 / 金额大写）→ 回写网格 formulaCfg
  const handleFormulaConfigChange = useCallback((patch: Record<string, any>) => {
    const univerGrid = (window as any).univerExcelGrid;
    if (!univerGrid || typeof univerGrid.setCellFormulaCfg !== 'function') {
      message.warning('设计器尚未就绪，请稍候再试');
      return;
    }
    const pos = (window as any).__excelFormulaCellPos || {};
    if (pos.row == null || pos.col == null) {
      message.warning('请先选中要配置的公式单元格');
      return;
    }
    const ok = univerGrid.setCellFormulaCfg(pos.row, pos.col, patch);
    if (ok) {
      setSelectedField((prev: any) =>
        prev?.cellType === 'formula'
          ? { ...prev, formulaCfg: { ...(prev.formulaCfg || {}), ...patch } }
          : prev,
      );
    } else {
      message.warning('仅支持配置公式单元格');
    }
  }, []);

  // ── 既有规范 风格「插入公式」弹框：网格桥接 → 打开 / 保存 / 清除 ──────────────
  const openFormulaDialog = useCallback(
    (row: number, col: number, expr?: string, cfg?: any, list?: FormulaConfig[], targetGridApi?: any) => {
      const grid: any = targetGridApi || (window as any).univerExcelGrid;
      const cur = grid?.getCellFormulaCfg?.(row, col);
      setFormulaFields(Array.isArray(grid?.getFormulaFields?.()) ? grid.getFormulaFields() : []);
      setFormulaDialog({
        row, col,
        expr: expr ?? cur?.expr ?? '=',
        cfg: cfg ?? cur?.cfg ?? {},
        list: Array.isArray(list) ? list : cur?.list ?? [],
        targetGridApi: targetGridApi || grid,
      });
    },
    [],
  );

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.row == null || d.col == null) return;
      openFormulaDialog(Number(d.row), Number(d.col), d.expr, d.cfg, d.list, d.targetGridApi);
    };
    window.addEventListener('excel-formula-dialog-open', onOpen);
    return () => window.removeEventListener('excel-formula-dialog-open', onOpen);
  }, [openFormulaDialog]);

  /** 属性面板「打开公式编辑器」：用选中公式格的坐标回显 */
  const handleOpenFormulaFromPanel = useCallback(() => {
    const pos = (window as any).__excelFormulaCellPos || {};
    if (pos.row == null || pos.col == null) {
      message.warning('请先选中公式单元格');
      return;
    }
    const grid: any = (window as any).univerExcelGrid;
    const row = Number(pos.row);
    const col = Number(pos.col);
    const ownCfg = grid?.getCellFormulaCfg?.(row, col);
    const meta = grid?.getCellFieldMeta?.(row, col);
    const fieldName = meta?.cellType === 'field' ? String(meta.fieldName || '') : '';
    const found = !ownCfg && fieldName
      ? (grid?.findFormulaCfgByFieldName?.(fieldName) || grid?.findFormulaCfgAcrossCanvases?.(fieldName))
      : null;
    openFormulaDialog(found?.row ?? row, found?.col ?? col, undefined, undefined, undefined, found?.gridApi);
  }, [openFormulaDialog, message]);

  const handleFormulaDialogSave = useCallback((payload: FormulaDialogPayload) => {
    if (!formulaDialog) return;
    // 跨画布编辑目标字段时，写回公式真正所在的画布（如从明细表编辑主表公式）
    const grid: any = formulaDialog.targetGridApi || (window as any).univerExcelGrid;
    if (!grid?.setCellFormula) {
      message.warning('设计器尚未就绪，请稍候再试');
      return;
    }
    // 一格多公式：整组写入（首条为主公式 → cell.f，其余条在 formulaCfgs 里）
    const list = Array.isArray(payload.list) ? payload.list : undefined;
    const canSaveList = !!list?.length && typeof grid.setCellFormulaList === 'function';
    const ok = canSaveList
      ? grid.setCellFormulaList(formulaDialog.row, formulaDialog.col, list)
      : grid.setCellFormula(formulaDialog.row, formulaDialog.col, payload.expr, payload.cfg);
    if (!ok) {
      message.warning('公式保存失败');
      return;
    }
    // 同步属性面板回显，避免仍显示旧值
    setSelectedField((prev: any) =>
      prev?.cellType === 'formula'
        ? { ...prev, formula: payload.expr, formulaCfg: payload.cfg, formulaList: list }
        : prev,
    );
    setFormulaDialog(null);
    setFormulaPickingHidden(false);
    setFormulaPickedRef(null);
    message.success('公式已保存');
  }, [formulaDialog, message]);

  const handleFormulaDialogClear = useCallback(() => {
    if (!formulaDialog) return;
    const grid: any = formulaDialog.targetGridApi || (window as any).univerExcelGrid;
    grid?.clearCellFormula?.(formulaDialog.row, formulaDialog.col);
    setSelectedField(null);
    setFormulaDialog(null);
    setFormulaPickingHidden(false);
    setFormulaPickedRef(null);
    message.success('公式已清除');
  }, [formulaDialog, message]);

  /** 「选择单元格」：临时隐藏弹框（不卸载，保留编辑内容），玩家点画布后回填 A1 引用 */
  const handleFormulaPickCell = useCallback(() => {
    formulaPickingRef.current = true;
    setFormulaPickingHidden(true);
  }, []);

  useEffect(() => {
    const onSelected = (e: Event) => {
      if (!formulaPickingRef.current) return;
      const d = (e as CustomEvent).detail || {};
      if (d.row == null || d.col == null) return;
      const colLetters = (() => {
        let n = Number(d.col) + 1;
        let s = '';
        while (n > 0) {
          const rem = (n - 1) % 26;
          s = String.fromCharCode(65 + rem) + s;
          n = Math.floor((n - 1) / 26);
        }
        return s;
      })();
      setFormulaPickedRef(`${colLetters}${Number(d.row) + 1}`);
      formulaPickingRef.current = false;
      setFormulaPickingHidden(false);
    };
    window.addEventListener('univer-cell-selected', onSelected);
    return () => window.removeEventListener('univer-cell-selected', onSelected);
  }, []);

  // 侧栏属性面板回调：按字段名直接回写字段属性（attr: 0-3）与禁止手工编辑（免坐标解析）
  // 元素格配置变更（如「合计字段」指定对哪个明细字段求和）→ 写回网格 elementConfig 并本地同步
  const handleElementConfigChange = useCallback(
    (patch: Record<string, any>) => {
      // 与其它工具栏回调一致，需在此处取网格实例：此前直接引用未声明的 univerGrid，
      // 导致「选中元素格 → 改属性」一进入就抛 ReferenceError（属性面板的回写通道实际不可用）。
      const univerGrid = (window as any).univerExcelGrid;
      if (!univerGrid || typeof univerGrid.setElementConfig !== 'function') {
        message.warning('设计器尚未就绪，请稍候再试');
        return;
      }
      const selection = univerGrid.getSelection?.() || univerGrid.getContextCell?.();
      if (!selection) {
        message.warning('请先选中要配置的单元格');
        return;
      }
      const ok = univerGrid.setElementConfig(selection.row, selection.col, patch);
      if (ok) {
        // selectedField 是 getCellFieldMeta 的快照，本地同步才能让面板立即回显
        setSelectedField((prev: any) =>
          prev ? { ...prev, elementConfig: { ...(prev.elementConfig || {}), ...patch } } : prev,
        );
      } else {
        message.warning('仅支持配置「插入」类元素单元格');
      }
    },
    [message],
  );

  const handlePanelFieldAttrChange = useCallback((attr: number, onlyShow: boolean) => {
    const univerGrid = (window as any).univerExcelGrid;
    const name = selectedField?.fieldName;
    if (!univerGrid || !name) return;
    univerGrid.setFieldAttrByName?.(name, attr);
    if (attr === 2 || attr === 3) univerGrid.setFieldOnlyShowByName?.(name, onlyShow);
    setFieldAttr(attr === 0 ? 'hidden' : attr === 1 ? 'readonly' : attr === 2 ? 'editable' : 'required');
    setOnlyShowActive(attr === 2 || attr === 3 ? onlyShow : false);
  }, [selectedField]);

  // ──────────────────────────────────────────────
  // 加载表单布局数据
  // ──────────────────────────────────────────────
  useEffect(() => {
    if (formId) {
      // 字段权限白名单或布局节点变化时，必须重新加载并按最新白名单过滤旧布局，
      // 否则字段配置变更后，已取消授权的字段仍会残留在 Univer 画布/配置中。
      loadFormLayout(true);
    }
  }, [formId, nodeKey, allowedFieldIdSet]);

  // ──────────────────────────────────────────────
  // 加载本表单拥有的明细表序号（用于「插入明细表」下拉）
  // ──────────────────────────────────────────────
  useEffect(() => {
    if (!formId) {
      setDetailTableOptions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await fieldDefinitionApi.getByFormId(formId);
        if (cancelled || !data || !Array.isArray(data)) return;
        const counts: Record<number, number> = {};
        data.forEach((f: any) => {
          if (f.isMain === 0 && f.detailTable && Number(f.detailTable) > 0 && isFieldAllowed(f)) {
            const idx = Number(f.detailTable);
            counts[idx] = (counts[idx] || 0) + 1;
          }
        });
        const list = Object.keys(counts)
          .map(Number)
          .sort((a, b) => a - b)
          .map((idx) => ({ idx, count: counts[idx] }));
        setDetailTableOptions(list);
      } catch (e) {
        console.warn('[ExcelDesign] 加载明细表列表失败:', e);
        setDetailTableOptions([]);
      }
    })();
    return () => { cancelled = true; };
  }, [formId, allowedFieldIdSet]);

  // ──────────────────────────────────────────────
  // 监听 Univer 右键菜单事件
  // ──────────────────────────────────────────────
  useEffect(() => {
    // 打开字段属性面板
    const handleFieldPropertyOpen = () => {
      const univerGrid = (window as any).univerExcelGrid;
      if (!univerGrid) return;
      try {
        const selection = univerGrid.getSelection?.();
        if (selection) {
          const fieldMeta = univerGrid.getCellFieldMeta?.(selection.row, selection.col);
          if (fieldMeta) {
            setSelectedField(fieldMeta);
          }
        }
      } catch (e) {
        console.warn('[FieldPropertyEvent] 打开字段属性失败:', e);
      }
    };
    window.addEventListener('univer-field-property-open', handleFieldPropertyOpen);
    return () => {
      window.removeEventListener('univer-field-property-open', handleFieldPropertyOpen);
    };
  }, []);

  /**
   * 单击选中「插入元素」格时，把该格完整元数据同步到右侧属性面板，
   * 使 elementConfig 可就地编辑（此前只有右键「字段属性」才更新 selectedField，
   * 元素格单击后面板不会切换）。
   *
   * 只接管 element 格：字段格沿用原有「右键属性 / 左侧字段面板拖拽预设」流程，
   * 避免选区变化把 handleFieldSelect 写入的 pending 预设属性覆盖掉。
   */
  useEffect(() => {
    const handleCellSelected = (e: Event) => {
      const { row, col } = (e as CustomEvent).detail || {};
      if (row == null || col == null) return;
      try {
        const grid = (window as any).univerExcelGrid;
        const meta = grid?.getCellFieldMeta?.(Number(row), Number(col));
        if (meta?.cellType === 'element') {
          setSelectedField({ ...meta });
          return;
        }
        // 公式格：展示/编辑公式配置（目标字段 / 触发时机 / 金额大写）
        const formula = grid?.getCellFormulaCfg?.(Number(row), Number(col));
        if (formula) {
          // 记录公式格坐标：属性面板回写时按坐标定位（与元素格的 setElementConfig 同思路）
          (window as any).__excelFormulaCellPos = { row: Number(row), col: Number(col) };
          setSelectedField({
            cellType: 'formula',
            fieldName: '',
            fieldLabel: '公式',
            formula: formula.expr,
            formulaCfg: formula.cfg || {},
            formulaList: formula.list || [],
          });
          return;
        }
        // 从元素格/公式格切走后清掉对应属性表单，避免停留在过期配置上
        setSelectedField((prev: any) =>
          prev?.cellType === 'element' || prev?.cellType === 'formula' ? null : prev,
        );
      } catch {
        /* 网格尚未就绪时忽略 */
      }
    };
    window.addEventListener('univer-cell-selected', handleCellSelected);
    return () => {
      window.removeEventListener('univer-cell-selected', handleCellSelected);
    };
  }, []);

  // ──────────────────────────────────────────────
  // 同步右键菜单设置的字段属性到工具栏高亮（只读/可编辑/必填）
  // ──────────────────────────────────────────────
  useEffect(() => {
    const handleAttrApplied = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const attr = detail?.attr;
      setFieldAttr(attr === 0 ? 'hidden' : attr === 1 ? 'readonly' : attr === 2 ? 'editable' : attr === 3 ? 'required' : null);
      setOnlyShowActive(detail?.onlyShow === true);
    };
    window.addEventListener('univer-field-attr-applied', handleAttrApplied as EventListener);
    return () => {
      window.removeEventListener('univer-field-attr-applied', handleAttrApplied as EventListener);
    };
  }, []);

  // 监听单元格选中状态 → 无字段元数据时禁用属性按钮；并按当前格属性回显高亮（只读/可编辑/必填/不显示 + 禁止手工编辑）
  useEffect(() => {
    const handleCellSelected = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setFieldAttrDisabled(detail?.hasField === false);
      const attr = detail?.fieldAttr;
      setFieldAttr(attr === 0 ? 'hidden' : attr === 1 ? 'readonly' : attr === 2 ? 'editable' : attr === 3 ? 'required' : null);
      setOnlyShowActive(detail?.onlyShow === true);
    };
    window.addEventListener('univer-cell-selected', handleCellSelected as EventListener);
    return () => {
      window.removeEventListener('univer-cell-selected', handleCellSelected as EventListener);
    };
  }, []);

  const loadFormLayout = async (force = false, typeOverride?: number, silent = false) => {
    if (!formId) return;
    setLoading(true);
    try {
      // 宿主已预生成完整布局：直接加载，避免先弹空设计器再补布局造成闪烁/竞态
      if (props.initialLayoutData && !initialLayoutAppliedRef.current) {
        initialLayoutAppliedRef.current = true;
        setLayoutData(props.initialLayoutData);
        setDetailLayouts(props.initialLayoutData.detailTables || {});
        setLoading(false);
        return;
      }
      // 使用 String(formId) 避免 JavaScript 大整数精度丢失；按节点 Key 隔离布局（后端带回退）
      // ⚠️ 第 4 参 inherit=false：**设计器不继承表单级通用布局**。
      //    节点没配过自己的布局 → 后端直接返回空 → 设计器打开空白（新建流程不会被
      //    该表单已配的"通用布局"预填内容），供该节点从零独立设计；与该节点保存的 nodeKey 隔离。
      //    运行时渲染走的仍是默认 inherit=true（未配布局的节点继续用通用布局，不会渲染成空表单）。
      // 第 2 参 = layoutType（自有值）。切换布局类型时由 typeOverride 传入新值，
      // 避免异步回调闭包读到切换前的旧 state（表现为「切了类型却加载旧布局」）。
      const result = await getFormLayout(String(formId), typeOverride ?? layoutType, nodeKey, false);
      if (result && result.data) {
        // layoutJson 是字符串，需要解析为对象
        let layoutJson = result.data.layoutJson;
        if (typeof layoutJson === 'string') {
          try {
            layoutJson = JSON.parse(layoutJson);
          } catch (e) {
            console.warn('解析 layoutJson 失败:', e);
            layoutJson = {};
          }
        }
        // 新表单或未保存布局时 layoutJson 可能为 undefined/null，规范成对象避免后续读取字段崩溃
        if (!layoutJson || typeof layoutJson !== 'object') {
          layoutJson = {};
        }

        // 修复历史布局：旧版拖入字段时未写入 fieldHtmlType / browserType，且把「浏览按钮」
        // 误判成下拉框 → 预览里「人力资源 / 多人力资源」等字段只显示空下拉框（类型信息全丢）。
        // 这里以「后端字段定义」为准回填（只补 fieldHtmlType 缺失的旧数据，不动新数据）。
        try {
          const fieldDefs = await fieldDefinitionApi.getByFormId(String(formId));
          if (Array.isArray(fieldDefs) && fieldDefs.length > 0) {
            backfillLayoutFieldMeta(layoutJson, fieldDefs);
          }
        } catch (e) {
          console.warn('[LoadFormLayout] 回填字段类型失败（不影响布局加载）:', e);
        }

        // 带字段权限白名单时，历史布局里的非授权字段不应进入设计画布
        if (allowedFieldIdSet) {
          layoutJson = filterLayoutByAllowedFields(layoutJson);
          console.log('[LoadFormLayout] 已按字段权限白名单过滤旧布局');
        }

        // 竞态防护：初始异步加载若晚于用户拖入字段才返回，会覆盖掉已带字段元数据的布局，
        // 进而触发 loadLayoutData 清空内存 Map → 随后的显式保存读到空 Map → 字段元数据丢失（无法持久化）。
        // 非强制加载（挂载/初次）时，若当前已有布局内容，则跳过，保留用户编辑结果。
        if (!force && layoutDataRef.current && Object.keys(layoutDataRef.current).length > 0) {
          console.log('[LoadFormLayout] 跳过覆盖：当前已有布局数据（避免异步加载覆盖用户编辑）', {
            currentKeys: Object.keys(layoutDataRef.current),
          });
          return;
        }

        // 布局级代码块：持久化在后端 layout_config 字段（JSON 字符串 { script }）
        let layoutCfg: any = result.data.layoutConfig;
        if (typeof layoutCfg === 'string') {
          try {
            layoutCfg = JSON.parse(layoutCfg);
          } catch (e) {
            console.warn('解析 layoutConfig 失败:', e);
            layoutCfg = {};
          }
        }
        updateLayoutScript(decodeScriptFromStorage((layoutCfg && layoutCfg.script) || ''));

        setLayoutData(layoutJson || {});
        // 明细表子画布布局随主布局的 detailTables 一并加载
        setDetailLayouts((layoutJson && layoutJson.detailTables) || {});
        // 页签独立布局（既有规范 etables.tab_N → tabTables）：与明细表同理随布局一起加载
        setTabLayouts((layoutJson && (layoutJson as any).tabTables) || {});
        // 每个页签各自独立的明细表子画布布局
        setTabDetailLayouts((layoutJson && (layoutJson as any).tabDetailTables) || {});
        console.log('[LoadFormLayout] 已加载布局数据', { hasFieldMeta: JSON.stringify(layoutJson).includes('fieldMeta') });
        if (!silent) message.success('布局数据加载成功');
      }
    } catch (error) {
      console.error('加载布局数据失败:', error);
      message.error('加载布局数据失败');
    } finally {
      setLoading(false);
    }
  };

  // 受控布局类型变化：立即加载对应类型的布局
  useEffect(() => {
    if (props.layoutType == null) return;
    loadFormLayout(true, props.layoutType);
  }, [props.layoutType]);

  // ──────────────────────────────────────────────
  // 保存表单布局 - 从 UniverExcelGrid 获取数据
  // ──────────────────────────────────────────────
  // 预览：取当前布局数据，在**新标签页**打开独立预览页。
  // 按excelPreView 的行为（预览是独立页面而非设计器内弹窗）。
  // 数据通过 localStorage 跨标签页传递（sessionStorage 按标签页隔离，新标签页读不到）。
  // 独立预览页、弹窗预览、左侧固定面板共用同一份布局数据组装逻辑
  const buildPreviewData = useCallback((): any => {
    const univerGrid = mainGridApiRef.current || (window as any).univerExcelGrid;
    if (!univerGrid || typeof univerGrid.saveLayoutData !== 'function') return null;
    const data = univerGrid.saveLayoutData();
    if (!data) return null;

    // 合并明细表子画布布局：detailTables 维护在父组件 layoutData 中，
    // 主画布 saveLayoutData() 只返回主表布局，需手动并入，预览才能渲染嵌套明细表。
    // 只保留主表仍有标记的明细表，剔除「被替换/删除后残留的孤儿明细表」（如明细表1被明细表2替换）。
    const usedDetailPreview = collectUsedDetailTables(data);
    const mergedTabTables = getMergedTabTables();
    const usedTabs = collectUsedTabIds(data);
    return {
      ...data,
      // 布局级代码块随预览数据一并传递，预览页注入执行（按表单加载时执行脚本）
      layoutConfig: { script: layoutScriptRef.current },
      detailTables: pruneDetailTables(
        (layoutDataRef.current && layoutDataRef.current.detailTables) || detailLayouts || {},
        usedDetailPreview,
      ),
      // 页签容器内容表（既有规范 etables.tab_N）：主画布 saveLayoutData() 只含主表，
      // 必须手动并入，否则预览时页签只有页签条、没有各自的独立 Excel 布局。
      tabTables: pruneTabTables(mergedTabTables, usedTabs),
      // 每个页签自己的明细表子画布布局
      tabDetailTables: pruneTabDetailTables(getMergedTabDetailTables(), mergedTabTables, usedTabs),
    };
  }, [detailLayouts, getMergedTabTables, getMergedTabDetailTables]);

  const handlePreview = useCallback(() => {
    const previewData = buildPreviewData();
    if (!previewData) {
      message.warning('暂无可预览的布局数据，请先拖入字段');
      return;
    }

    // 先缓存数据，再开窗，保证新标签页一定能读到
    try {
      localStorage.setItem(EXCEL_PREVIEW_DATA_KEY, JSON.stringify(previewData));
    } catch (e) {
      console.warn('[预览] 布局数据写入本地存储失败，回退为弹窗预览:', e);
    }

    const search = new URLSearchParams({ t: String(Date.now()) });
    if (formId) search.set('formId', String(formId));
    if (formName) search.set('formName', formName);
    const url = `/formmode/exceldesign/ExcelPreviewPage?${search.toString()}`;

    // 新标签页加载期间先给点击反馈，避免用户以为按钮无响应
    const hideLoading = message.loading('正在打开预览页…', 0);
    const win = window.open(url, '_blank');
    if (win) hideLoading();

    // 新标签页被浏览器拦截时，回退为弹窗预览，保证功能不失效
    if (!win) {
      hideLoading();
      message.info('新标签页被浏览器拦截，已改用弹窗预览');
      // 用 previewData（含 layoutConfig/detailTables）而非原始 data，保证弹窗预览同样能执行代码块
      setPreviewData(previewData);
      setPreviewVisible(true);
    }
  }, [buildPreviewData, formId, formName, message]);

  const refreshPreviewPanel = useCallback(() => {
    const data = buildPreviewData();
    if (data) setPreviewPanelData(data);
  }, [buildPreviewData]);

  const handlePreviewPanelCollapsed = useCallback((collapsed: boolean) => {
    setPreviewPanelCollapsed(collapsed);
    try { sessionStorage.setItem('excelDesignerAreaPreviewCollapsed', collapsed ? '1' : '0'); } catch { /* ignore */ }
  }, []);

  // 右侧完成一次操作后刷新一次；批量操作由网格侧防抖合并，编辑过程中不连续刷新
  useEffect(() => {
    const onOperationComplete = () => {
      // 子画布操作会先更新父组件 state，延后一拍再取快照，避免拿到旧布局
      setTimeout(() => refreshPreviewPanel(), 50);
    };
    window.addEventListener('excel-designer-operation-complete', onOperationComplete);
    window.addEventListener('univer-fields-changed', onOperationComplete);
    window.addEventListener('univer-field-attr-applied', onOperationComplete);
    return () => {
      window.removeEventListener('excel-designer-operation-complete', onOperationComplete);
      window.removeEventListener('univer-fields-changed', onOperationComplete);
      window.removeEventListener('univer-field-attr-applied', onOperationComplete);
    };
  }, [refreshPreviewPanel]);

  // 首次加载出布局时给面板一个初始快照；之后只由右侧操作完成事件/手动刷新更新
  useEffect(() => {
    if (previewPanelData || !layoutData || Object.keys(layoutData).length === 0) return;
    refreshPreviewPanel();
  }, [layoutData, previewPanelData, refreshPreviewPanel]);

  const handleSave = useCallback(async (options?: { silent?: boolean }): Promise<boolean> => {
    console.log('[Save] handleSave 触发', { formId, nodeKey, silent: !!options?.silent });
    if (!formId) {
      message.warning('请先选择表单');
      return false;
    }

    // 优先用主画布 API：打开明细表子画布时 window.univerExcelGrid 会被子实例覆盖，
    // 此时若直接保存会只拿到子画布布局；用 mainGridApiRef 保证始终拿到主表布局。
    const univerGrid = mainGridApiRef.current || (window as any).univerExcelGrid;
    if (!univerGrid) {
      if (!options?.silent) message.error('Excel组件未初始化');
      return false;
    }

    // saveLayoutData 在 Univer 实例已销毁（弹窗重开/组件重挂载）时会抛 InjectorAlreadyDisposedError，
    // 必须就地兜住：否则异常直接中断点击回调 → 无提示、无请求（表现为「点保存没反应」）。
    let sheetLayoutData: any = null;
    try {
      sheetLayoutData = univerGrid.saveLayoutData();
    } catch (e) {
      console.error('[Save] 获取布局数据异常:', e);
      if (!options?.silent) message.error(`获取布局数据失败：${(e as Error)?.message || e}`);
      return false;
    }
    if (!sheetLayoutData) {
      if (!options?.silent) message.error('获取布局数据失败：Excel 组件尚未就绪，请稍候重试');
      return false;
    }

    // 合并明细表子画布布局：主画布 saveLayoutData() 只返回主表布局（detailTables 由父组件维护），
    // 必须一并写入后端，否则「总保存」后明细表布局丢失（预览页 handlePreview 已做同样合并，此处补齐）。
    // 只保留主表仍有标记的明细表，剔除「被替换/删除后残留的孤儿明细表」（如明细表1被明细表2替换后，明细表1不再写出）。
    const usedDetail = collectUsedDetailTables(sheetLayoutData);
    const mergedTabTables = getMergedTabTables();
    const usedTabs = collectUsedTabIds(sheetLayoutData);
    const tabsForSave = pruneTabTables(getMergedTabTables(), usedTabs);
    const finalLayoutData = {
      ...sheetLayoutData,
      detailTables: pruneDetailTables(
        (layoutDataRef.current && layoutDataRef.current.detailTables) || detailLayouts || {},
        usedDetail,
      ),
      // 页签容器内容表（既有规范 etables.tab_N）：与明细表同理，主画布保存不含，
      // 必须一并写入后端，否则「保存→重新打开」页签的独立 Excel 布局全丢。
      tabTables: tabsForSave,
      // 每个页签各自的明细表子画布布局，随布局一并落库
      tabDetailTables: pruneTabDetailTables(getMergedTabDetailTables(), mergedTabTables, usedTabs),
    };

    setSaving(true);
    try {
      const formData = {
        formId: String(formId),  // 保持字符串格式，避免 JavaScript 大整数精度丢失
        layoutName: nodeKey ? `表单${formId}_节点${nodeKey}的布局` : `表单${formId}的布局`,
        layoutJson: JSON.stringify(finalLayoutData),  // 转换为 JSON 字符串（含明细表子画布布局）
        // 布局级代码块写回后端已有字段 form_layout.layout_config（无需改动后端与表结构）。
        // 必须编码后提交：后端 XSS 过滤会剥掉明文里的 <script> 标签。
        layoutConfig: JSON.stringify({ script: encodeScriptForStorage(layoutScriptRef.current) }),
        status: 1,
        // 布局类型（自有值）：此前恒为后端默认 0（编辑），导致「显示/监控/打印」布局无法分别保存。
        layoutType,
        // 绑定流程节点：按节点隔离布局（后端 getByFormId 支持 nodeKey 回退到表单级通用）
        nodeKey: nodeKey ? String(nodeKey) : undefined,
      };
      console.log('[Save] 提交请求', { formId, nodeKey, len: formData.layoutJson.length });
      const res: any = await saveFormLayout(formData);
      console.log('[Save] 服务端返回:', res);
      // 后端 R.fail（如「表单ID不存在」）同样返回 HTTP 200，必须判 code，
      // 否则会显示「保存成功」但库里什么都没写（表现为「点了保存、数据没保存」）。
      const code = res?.code;
      if (code !== undefined && code !== null && Number(code) !== 200 && Number(code) !== 0) {
        console.error('[Save] 后端返回失败:', res);
        if (!options?.silent) message.error(`保存失败：${res?.msg || res?.message || '后端返回失败'}`);
        return false;
      }
      if (!options?.silent) message.success('保存成功');
      // 保存成功即通知宿主做「布局必填 → 节点 BPMN 字段权限」联动（异步，不阻塞保存返回）
      props.onSaved?.();

      // 保存成功后重新加载布局数据，确保页面显示最新数据（强制刷新，覆盖用户编辑）
      await loadFormLayout(true, undefined, !!options?.silent);
      return true;
    } catch (error) {
      console.error('保存失败:', error);
      if (!options?.silent) message.error('保存失败');
      return false;
    } finally {
      setSaving(false);
    }
  }, [formId, nodeKey, detailLayouts, getMergedTabTables, getMergedTabDetailTables, message, loadFormLayout, props.onSaved]);

  // 代码块弹窗的「保存」：更新布局级脚本并立即持久化。
  // 按InsertCode 弹窗的「保存 / 关闭」按钮语义 —— 代码块不写入单元格，只存布局级脚本。
  const handleSaveLayoutScript = useCallback(
    async (script: string): Promise<boolean> => {
      updateLayoutScript(script);
      return await handleSave();
    },
    [handleSave, updateLayoutScript],
  );

  // 把保存入口回传给宿主（弹窗底部「保存」按钮）：调用方把 save 存进 ref 即可，不触发重渲染。
  useEffect(() => {
    props.onReady?.({ save: handleSave });
  }, [props.onReady, handleSave]);

  // ──────────────────────────────────────────────
  // 字段选择 → 准备放置到 Excel 单元格
  // 参照迁移文档 §5.3 字段绑定
  // ──────────────────────────────────────────────
  const handleFieldSelect = useCallback((field: any) => {
    console.log('[handleFieldSelect] 收到字段:', field);

    // 判断字段来源：来自后端表单字段 vs 静态字段类型
    // FieldDefinition 特征：有 id、fieldName 和 fieldLabel 属性（后端字段）
    // 静态字段特征：有 label 和 type 属性
    const isFormField = !!(field.id && (field.fieldName || field.fieldLabel));

    console.log('[handleFieldSelect] 字段类型判断:', {
      isFormField,
      hasId: !!field.id,
      hasFieldName: !!field.fieldName,
      hasFieldLabel: !!field.fieldLabel,
      fieldLabel: field.fieldLabel,
      label: field.label,
    });

    // 构造完整的 pendingField 对象
    const pending = {
      ...field,
      // 字段ID：后端字段用 id，静态类型用 type 或生成的 ID
      id: field.id || field.fieldId || `static_${field.type}_${Date.now()}`,
      // 字段名称（数据库字段名）
      fieldName: field.fieldName || field.name || field.type || 'unknown',
      // 字段标签（显示名称）- 添加默认值防止 undefined
      fieldLabel: field.fieldLabel || field.label || field.fieldName || field.type || '未命名字段',
      // 字段类型：后端字段用 fieldHtmlType/fieldType，静态类型用 type
      fieldHtmlType: field.fieldHtmlType || 1,
      fieldType: field.fieldType || 1,
      // 兼容旧代码
      type: isFormField ? 'formField' : (field.type || 'unknown'),
      label: field.fieldLabel || field.label || field.fieldName || '未命名字段',
      // 其他属性
      required: false,
      readonly: false,
      defaultValue: '',
      placeholder: '',
      tooltip: '',
      options: [],
    };

    console.log('[handleFieldSelect] 构造后的 pending:', {
      id: pending.id,
      fieldName: pending.fieldName,
      fieldLabel: pending.fieldLabel,
      type: pending.type,
    });

    setPendingField(pending);
    setSelectedField(pending);

    // 挂载到 window 供 UniverExcelGrid 内部通过事件访问
    (window as any).__pendingField = pending;

    message.info(`已选中字段 "${pending.fieldLabel}"，请拖拽到 Excel 单元格`);
  }, []);

  // ──────────────────────────────────────────────
  // 取消待放置字段（Escape 键或手动清理）
  // ──────────────────────────────────────────────
  const clearPendingField = useCallback(() => {
    setPendingField(null);
    (window as any).__pendingField = null;
    message.info('已取消字段放置');
  }, []);

  // 监听 Escape 键取消待放置状态
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pendingField) {
        clearPendingField();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingField, clearPendingField]);

  // ──────────────────────────────────────────────
  // 字段悬停 → 高亮对应单元格
  // ──────────────────────────────────────────────
  const handleFieldHover = useCallback((field: any | null) => {
    setHoveredField(field);
  }, []);

  // ──────────────────────────────────────────────
  // 布局变更回调
  // ──────────────────────────────────────────────
  const handleLayoutChange = useCallback((data: any) => {
    // 直接替换，不要与 prev 合并。
    // saveLayoutData 会先用 parentData（顶层 cellData）回调一次，再以 result（sheets）回调一次；
    // 若合并就会残留上一次的 sheets（过期数据），而 UniverExcelGrid 解析布局时优先取 sheets，
    // 于是会把过期布局重新灌回表格（如"清空单元格后又自动恢复"、字段元数据回滚）。
    // 但需保留明细表子画布布局（detailTables）与页签独立布局（tabTables），
    // 否则主画布保存会把它们丢掉的。
    setLayoutData((prev: any) => ({
      ...data,
      detailTables: prev.detailTables || {},
      tabTables: (prev as any).tabTables || {},
      tabDetailTables: (prev as any).tabDetailTables || {},
    }));
  }, []);

  // ──────────────────────────────────────────────
  // 打开 / 关闭明细表子画布
  // ──────────────────────────────────────────────
  const openDetailCanvas = useCallback((idx: number, tabId?: string | null) => {
    // 字段权限白名单下，未授权字段所属的明细表不允许进入设计
    if (allowedFieldIdSet && !detailTableOptions.some((o) => o.idx === idx)) {
      message.warning(`明细表${idx}没有可配置的字段权限，已跳过`);
      return;
    }
    // 记下发起打开的画布 API，关闭子画布后恢复（子实例会覆盖 window.univerExcelGrid）
    detailParentApiRef.current = (window as any).univerExcelGrid;
    if (!tabId) mainGridApiRef.current = detailParentApiRef.current;
    setDetailOwnerTabId(tabId ?? null);
    setEditingDetail(idx);
  }, [allowedFieldIdSet, detailTableOptions, message]);

  // 主表画布中某明细表标记被删除（整行/整列删除、清空内容、快捷键删除等）时，
  // 级联清理对应的明细表子画布布局，避免「孤儿明细表」（标记没了但子画布布局还在，数据关联失效）。
  const handleDetailMarkerRemoved = useCallback((idx: number) => {
    setDetailLayouts((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    setLayoutData((prev: any) => {
      const next = { ...prev, detailTables: { ...(prev.detailTables || {}) } };
      delete next.detailTables[idx];
      return next;
    });
  }, []);

  const closeDetailCanvas = useCallback(() => {
    setEditingDetail(null);
    setDetailOwnerTabId(null);
    // 恢复发起打开的画布 API（主画布或页签画布），避免拖放/属性操作失效
    const parent = detailParentApiRef.current || mainGridApiRef.current;
    if (parent) {
      (window as any).univerExcelGrid = parent;
    }
  }, []);

  /** 页签画布里明细表标记被删除：只清理该页签自己的明细表子布局 */
  const handleTabDetailMarkerRemoved = useCallback((tabId: string, idx: number) => {
    setTabDetailLayouts((prev) => {
      const details = { ...(prev[tabId] || {}) };
      delete details[idx];
      return { ...prev, [tabId]: details };
    });
    if (detailOwnerTabId === tabId && editingDetail === idx) {
      closeDetailCanvas();
    }
  }, [detailOwnerTabId, editingDetail, closeDetailCanvas]);

  // ──────────────────────────────────────────────
  // 「表单结构」面板：字段属性三态 / 删除字段
  // ──────────────────────────────────────────────
  /**
   * 删除某字段前，确保「该字段所在画布」已激活。
   *
   * <p>window.univerExcelGrid 始终指向**当前激活画布**（主画布或某个明细子画布，
   * 子画布打开时会覆盖它、关闭时由 closeDetailCanvas 还原）。因此结构面板里删除
   * 明细表字段时，若当前不在对应明细画布，需先切过去。
   *
   * @return true=可以继续操作；false=已切换画布，本次操作中止（提示用户再点一次）
   */
  const ensureActiveCanvas = useCallback(
    (scope: string): boolean => {
      if (scope === 'main') {
        if (editingDetail != null) {
          closeDetailCanvas();
          message.info('已返回主表，请再次操作');
          return false;
        }
        return true;
      }
      const idx = Number(String(scope).replace('dt', ''));
      if (!Number.isFinite(idx)) return false;
      if (editingDetail !== idx) {
        openDetailCanvas(idx, editingTabId);
        message.info(`已切换到「明细表${idx}」画布，请再次操作`);
        return false;
      }
      return true;
    },
    [editingDetail, editingTabId, openDetailCanvas, closeDetailCanvas, message],
  );

  /** 结构面板：删除字段（整字段移除并把格子还原为初始状态） */
  const handleStructureDelete = useCallback(
    (f: StructField) => {
      if (!ensureActiveCanvas(f.scope)) return;
      const grid: any = (window as any).univerExcelGrid;
      if (!grid?.removeFieldById) {
        message.error('画布未就绪，请稍候再试');
        return;
      }
      grid.removeFieldById(f.fieldId, f.fieldName);
      message.success(`字段「${f.fieldLabel}」已删除并还原为初始状态`);
    },
    [ensureActiveCanvas, message],
  );

  // ──────────────────────────────────────────────
  // 表格实时上报的「已放置字段集合」
  // UniverExcelGrid 在每次保存/重载后都会广播 univer-fields-changed，
  // 面板置灰优先用它，避免只依赖 layoutData 推导时「清空后面板不刷新」。
  // ──────────────────────────────────────────────
  const [gridUsedKeys, setGridUsedKeys] = useState<Set<string> | null>(null);
  // 撤销/重做按钮可用状态：由表格侧 IUndoRedoService.undoRedoStatus$ 实时上报
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  useEffect(() => {
    const onFieldsChanged = (e: Event) => {
      const keys = (e as CustomEvent)?.detail?.keys;
      console.log('[ExcelDesign] 收到 univer-fields-changed =', keys ? Array.from(keys) : null);
      if (keys instanceof Set) setGridUsedKeys(new Set(keys));
    };
    window.addEventListener('univer-fields-changed', onFieldsChanged);
    return () => window.removeEventListener('univer-fields-changed', onFieldsChanged);
  }, []);

  // 表格侧订阅 IUndoRedoService.undoRedoStatus$ 后广播的撤销/重做栈状态，用于切换按钮可用/禁用
  useEffect(() => {
    const onStatus = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      setCanUndo(!!detail.canUndo);
      setCanRedo(!!detail.canRedo);
    };
    window.addEventListener('univer-undoredo-status', onStatus);
    return () => window.removeEventListener('univer-undoredo-status', onStatus);
  }, []);

  // ── 轮询兜底：直接向表格查询「当前已放置字段」与「撤销/重做状态」──
  // 事件链路（表格 dispatch → window 监听 → setState）任一环失效，都会表现为
  // 「删除字段后面板不变黑」。这里每 700ms 主动向表格查询一次作为兜底，
  // 使面板置灰状态与撤销/重做按钮可用状态必然与表格实际一致，不再依赖事件是否送达。
  useEffect(() => {
    const timer = setInterval(() => {
      const api = (window as any).univerExcelGrid;
      if (!api) return;
      // 已放置字段轮询兜底
      if (typeof api.getUsedFieldKeys === 'function') {
        try {
          const keys = api.getUsedFieldKeys();
          if (keys instanceof Set) {
            setGridUsedKeys((prev) => {
              // 集合内容未变化时保持原引用，避免无谓重渲染
              if (prev && prev.size === keys.size && Array.from(prev).every((k) => keys.has(k))) return prev;
              console.log('[ExcelDesign] 轮询校正已放置字段 =', Array.from(keys));
              return new Set(keys);
            });
          }
        } catch { /* 忽略单次查询异常 */ }
      }
      // 撤销/重做状态轮询兜底
      if (typeof api.getUndoRedoStatus === 'function') {
        try {
          const st = api.getUndoRedoStatus();
          if (st) {
            const cu = !!st.canUndo;
            const cr = !!st.canRedo;
            setCanUndo((p) => (p === cu ? p : cu));
            setCanRedo((p) => (p === cr ? p : cr));
          }
        } catch { /* 忽略单次查询异常 */ }
      }
    }, 700);
    return () => clearInterval(timer);
  }, []);

  // ──────────────────────────────────────────────
  // 已拖入字段集合（供字段面板置灰）：按当前画布隔离，页签不继承主表占用
  // key 格式：`${fieldId}_${cellType}`，标签与字段占位符各自独立计数
  // ──────────────────────────────────────────────
  const usedFieldKeys = useMemo(
    () => buildUsedFieldKeys(layoutData, detailLayouts, gridUsedKeys),
    [layoutData, gridUsedKeys, detailLayouts],
  );
  // 页签画布只看该页签自己的主表 + 明细表占用
  const tabUsedFieldKeys = useMemo(
    () => (editingTabId
      ? buildUsedFieldKeys(tabLayouts[editingTabId], tabDetailLayouts[editingTabId] || {})
      : usedFieldKeys),
    [editingTabId, tabLayouts, tabDetailLayouts, usedFieldKeys],
  );
  // 从页签里打开的明细子画布同样用该页签的占用集合
  const detailUsedFieldKeys = useMemo(
    () => (detailOwnerTabId
      ? buildUsedFieldKeys(tabLayouts[detailOwnerTabId], tabDetailLayouts[detailOwnerTabId] || {})
      : usedFieldKeys),
    [detailOwnerTabId, tabLayouts, tabDetailLayouts, usedFieldKeys],
  );

  // ══════════════════════════════════════════════
  // Univer Event.Drop 原生拖拽放置事件处理
  // 功能：从左侧 FieldPalette 拖拽字段到 Univer canvas 单元格时，
  //       自动将字段数据填入目标单元格，提供完整的视觉反馈和异常处理
  // ══════════════════════════════════════════════

  /** 拖拽放置成功后的临时高亮状态（用于视觉反馈） */
  const [dropFlash, setDropFlash] = useState<{ row: number; col: number; label: string } | null>(null);
  const dropFlashTimerRef = useRef<any>(null);
  const dropDisposeRef = useRef<(() => void) | null>(null);

  /**
   * 订阅 Univer Event.Drop 事件的核心逻辑
   * 在 FUniver API 就绪后，注册拖拽放置回调
   * 每次拖拽放置会：
   *   1. 从 dataTransfer 解析字段数据（支持 application/json + text/plain 两种格式）
   *   2. 验证字段数据完整性
   *   3. 检查目标单元格是否已被占用
   *   4. 调用 UniverExcelGrid.handleFieldDrop 执行放置
   *   5. 清理 pendingField 状态
   *   6. 触发临时视觉高亮反馈
   */
  // ⚠️ 临时禁用 Event.Drop 订阅，避免与 useDrop 冲突
  // 只使用 React DnD 的 useDrop 处理拖放
  /*
  useEffect(() => {
    // 只针对该组件内的全局状态标记，防止重复订阅
    let retryTimer: any = null;
    let isSubscribed = false;

    console.log('[Event.Drop][Lifecycle] useEffect 初始化，开始准备订阅');

    const doSubscribe = () => {
      console.log('[Event.Drop][Subscribe] doSubscribe 开始执行');

      // 1. 获取 FUniver Facade API 实例
      const fAPI = (window as any).__univerFAPI;
      console.log('[Event.Drop][Dependency] 检查 window.__univerFAPI:', {
        exists: !!fAPI,
        hasEvent: !!(fAPI && fAPI.Event),
        hasAddEvent: !!(fAPI && typeof fAPI.addEvent === 'function'),
      });
      if (!fAPI || !fAPI.Event || !fAPI.addEvent) {
        console.warn('[Event.Drop][Dependency] FUniver API 未就绪, 返回 false 等待重试');
        return false;
      }

      // 2. 获取 UniverExcelGrid 组件引用（必须有 handleFieldDrop）
      const univerGrid = (window as any).univerExcelGrid;
      const hasHandleFieldDrop = !!(univerGrid && typeof univerGrid.handleFieldDrop === 'function');
      console.log('[Event.Drop][Dependency] 检查 window.univerExcelGrid:', {
        exists: !!univerGrid,
        hasHandleFieldDrop,
        exposedMethods: univerGrid ? Object.keys(univerGrid) : [],
      });
      if (!univerGrid || !hasHandleFieldDrop) {
        console.warn('[Event.Drop][Dependency] UniverExcelGrid 未就绪, 返回 false 等待重试');
        return false;
      }

      console.log('[Event.Drop][Subscribe] FUniver API + UniverExcelGrid 已就绪，开始订阅...');

      try {
        // 3. 订阅 Event.Drop
        const eventName = fAPI.Event.Drop;
        console.log('[Event.Drop][Subscribe] 调用 fAPI.addEvent, 事件名称:', {
          eventName,
          eventType: typeof eventName,
          availableEvents: Object.keys(fAPI.Event || {}),
        });

        const disposable = fAPI.addEvent(eventName, (params: any) => {
          // ── 回调入口日志 ──
          console.log('[Event.Drop][Callback] ====== 收到拖拽放置事件 ======');
          console.log('[Event.Drop][Callback] 回调已触发！', {
            timestamp: Date.now(),
            paramsType: typeof params,
            paramsKeys: params ? Object.keys(params) : []
          });
          console.log('[Event.Drop][Callback] params 原始值:', {
            type: typeof params,
            isNull: params === null,
            isUndefined: params === undefined,
            keys: params ? Object.keys(params) : [],
          });
          console.log('[Event.Drop][Callback] params 完整内容:', params);

          const { row, column, dataTransfer } = params || {};

          // ── 坐标解析日志 ──
          const colLetter = column !== undefined && column !== null ? String.fromCharCode(65 + Number(column)) : '?';
          const rowNum = row !== undefined && row !== null ? Number(row) + 1 : '?';
          console.log('[Event.Drop][Position] 目标单元格坐标:', {
            rawRow: row,
            rawColumn: column,
            rowType: typeof row,
            columnType: typeof column,
            displayRef: `(${rowNum}, ${colLetter})`,
            isValid: row !== undefined && row !== null && column !== undefined && column !== null,
          });

          // ── 3a. 验证 dataTransfer ──
          console.log('[Event.Drop][DataTransfer] dataTransfer 检查:', {
            exists: !!dataTransfer,
            type: typeof dataTransfer,
            types: dataTransfer ? Array.from(dataTransfer.types || []) : [],
            filesCount: dataTransfer?.files?.length ?? 0,
            effectAllowed: dataTransfer?.effectAllowed ?? 'N/A',
            dropEffect: dataTransfer?.dropEffect ?? 'N/A',
          });
          if (!dataTransfer) {
            console.warn('[Event.Drop][DataTransfer] dataTransfer 为空，忽略此次放置');
            console.log('[Event.Drop][Callback] ====== 结束（dataTransfer 为空）======');
            return;
          }

          // ── 3b. 从 dataTransfer 解析字段数据 ──
          // 优先使用 handleFieldSelect 后设置的 __pendingField（包含完整后端字段属性）
          // 然后尝试从 dataTransfer 的 application/json 解析
          // 最后 fallback 到 text/plain
          let fieldData: any = null;
          const pendingField = (window as any).__pendingField;
          console.log('[Event.Drop][FieldData] ====== 开始字段数据解析 ======');
          console.log('[Event.Drop][FieldData] Step 1 - 检查 window.__pendingField:', {
            exists: !!pendingField,
            fieldLabel: pendingField?.fieldLabel,
            fieldName: pendingField?.fieldName,
            fieldId: pendingField?.id || pendingField?.fieldId,
            pendingKeys: pendingField ? Object.keys(pendingField) : [],
          });

          if (pendingField) {
            fieldData = pendingField;
            console.log('[Event.Drop][FieldData] ✅ Step 1 命中: 使用 __pendingField');
          }

          if (!fieldData) {
            console.log('[Event.Drop][FieldData] Step 2 - 尝试从 dataTransfer.application/json 解析');
            const jsonData = dataTransfer.getData('application/json');
            console.log('[Event.Drop][FieldData] dataTransfer.getData("application/json") 结果:', {
              rawLength: jsonData?.length ?? 0,
              preview: jsonData ? jsonData.substring(0, 200) : '(empty)',
            });
            if (jsonData) {
              try {
                fieldData = JSON.parse(jsonData);
                console.log('[Event.Drop][FieldData] ✅ Step 2 命中: 从 application/json 解析成功:', {
                  fieldLabel: fieldData?.fieldLabel,
                  fieldName: fieldData?.fieldName,
                  fieldId: fieldData?.id || fieldData?.fieldId,
                  fieldType: fieldData?.fieldHtmlType || fieldData?.fieldType,
                  parsedKeys: Object.keys(fieldData),
                });
              } catch (e) {
                console.error('[Event.Drop][FieldData] ❌ Step 2 解析 application/json 异常:', {
                  error: (e as Error).message,
                  stack: (e as Error).stack?.substring(0, 200),
                  rawPreview: jsonData.substring(0, 300),
                });
              }
            } else {
              console.log('[Event.Drop][FieldData] Step 2 跳过: dataTransfer 中无 application/json 数据');
            }
          }

          if (!fieldData) {
            console.log('[Event.Drop][FieldData] Step 3 - 尝试从 dataTransfer.text/plain 解析');
            const textData = dataTransfer.getData('text/plain');
            console.log('[Event.Drop][FieldData] dataTransfer.getData("text/plain") 结果:', {
              textData,
              length: textData?.length ?? 0,
            });
            if (textData) {
              console.log('[Event.Drop][FieldData] Step 3a - 检查 __pendingField 是否匹配 text/plain:', {
                textData,
                pendingFieldLabel: pendingField?.fieldLabel,
                pendingFieldName: pendingField?.fieldName,
                labelMatch: pendingField?.fieldLabel === textData,
                nameMatch: pendingField?.fieldName === textData,
              });
              const p = (window as any).__pendingField;
              if (p && (p.fieldLabel === textData || p.fieldName === textData)) {
                fieldData = p;
                console.log('[Event.Drop][FieldData] ✅ Step 3 命中: 通过 text/plain 匹配到 __pendingField');
              } else {
                console.log('[Event.Drop][FieldData] Step 3 无法匹配: text/plain 数据无法关联到已选字段');
              }
            } else {
              console.log('[Event.Drop][FieldData] Step 3 跳过: dataTransfer 中无 text/plain 数据');
            }
          }

          // ── 3c. 验证字段数据是否有效 ──
          console.log('[Event.Drop][FieldData] ====== 字段数据验证 ======');
          const finalFieldData = fieldData;
          console.log('[Event.Drop][FieldData] 最终字段数据概览:', {
            exists: !!finalFieldData,
            hasId: !!(finalFieldData?.id || finalFieldData?.fieldId),
            hasFieldName: !!finalFieldData?.fieldName,
            hasFieldLabel: !!finalFieldData?.fieldLabel,
            fieldLabel: finalFieldData?.fieldLabel || '(empty)',
            fieldName: finalFieldData?.fieldName || '(empty)',
            fieldId: finalFieldData?.id || finalFieldData?.fieldId || '(empty)',
            fieldHtmlType: finalFieldData?.fieldHtmlType || '(empty)',
            fieldType: finalFieldData?.fieldType || '(empty)',
            fullPayload: finalFieldData ? JSON.stringify(finalFieldData).substring(0, 500) : '(null)',
          });

          if (!finalFieldData || (!finalFieldData.id && !finalFieldData.fieldName && !finalFieldData.fieldLabel)) {
            console.warn('[Event.Drop][FieldData] ❌ 字段数据验证失败:', {
              reason: !finalFieldData ? 'fieldData 为空' : '缺少 id/fieldName/fieldLabel',
              fieldData: finalFieldData,
            });
            message.warning({
              content: '请先点击左侧字段面板选中字段，再拖拽到 Excel 单元格',
              key: 'drop-field-warning',
              duration: 3,
            });
            console.log('[Event.Drop][Callback] ====== 结束（字段数据无效）======');
            return;
          }
          console.log('[Event.Drop][FieldData] ✅ 字段数据验证通过');

          // ── 3d. 检查目标单元格是否已被占用 ──
          console.log('[Event.Drop][CellCheck] ====== 目标单元格占用检查 ======');
          console.log('[Event.Drop][CellCheck] 目标:', {
            row,
            column,
            cellRef: `(${rowNum}, ${colLetter})`,
            hasGetCellFieldMeta: typeof univerGrid.getCellFieldMeta === 'function',
          });
          if (typeof univerGrid.getCellFieldMeta === 'function') {
            const existingMeta = univerGrid.getCellFieldMeta(row, column);
            console.log('[Event.Drop][CellCheck] getCellFieldMeta 查询结果:', {
              hasMeta: !!existingMeta,
              fieldId: existingMeta?.fieldId || '(none)',
              fieldLabel: existingMeta?.fieldLabel || '(none)',
              fieldName: existingMeta?.fieldName || '(none)',
              fullMeta: existingMeta ? JSON.stringify(existingMeta) : '(null)',
            });
            if (existingMeta && existingMeta.fieldId) {
              console.warn('[Event.Drop][CellCheck] ❌ 目标单元格已被占用，阻止放置:', {
                row,
                column,
                cellRef: `(${rowNum}, ${colLetter})`,
                existingField: existingMeta.fieldLabel,
                newField: finalFieldData.fieldLabel || finalFieldData.fieldName,
              });
              message.warning({
                content: `单元格 (${rowNum}, ${colLetter}) 已被字段"${existingMeta.fieldLabel}"占用`,
                key: 'cell-occupied',
                duration: 3,
              });
              console.log('[Event.Drop][Callback] ====== 结束（单元格被占用）======');
              return;
            }
            console.log('[Event.Drop][CellCheck] ✅ 目标单元格空闲，可以放置');
          } else {
            console.log('[Event.Drop][CellCheck] ⚠️ getCellFieldMeta 不可用，跳过占用检查');
          }

          // ── 3e. 执行字段放置 ──
          console.log('[Event.Drop][Execute] ====== 开始执行字段放置 ======');
          console.log('[Event.Drop][Execute] 调用参数:', {
            field: {
              id: finalFieldData.id || finalFieldData.fieldId,
              fieldName: finalFieldData.fieldName,
              fieldLabel: finalFieldData.fieldLabel,
              fieldHtmlType: finalFieldData.fieldHtmlType,
            },
            row,
            column,
            cellRef: `(${rowNum}, ${colLetter})`,
          });
          console.log('[Event.Drop][Execute] 调用 univerGrid.handleFieldDrop...');
          try {
            const startTime = Date.now();
            univerGrid.handleFieldDrop(finalFieldData, row, column);
            const elapsed = Date.now() - startTime;
            console.log('[Event.Drop][Execute] ✅ handleFieldDrop 调用成功:', {
              elapsed: `${elapsed}ms`,
              field: finalFieldData.fieldLabel || finalFieldData.fieldName,
              target: `(${rowNum}, ${colLetter})`,
            });

            // 成功提示（使用固定 key 避免重复弹出）
            const successMsg = `字段"${finalFieldData.fieldLabel || finalFieldData.fieldName}" 已放置到单元格 (${rowNum}, ${colLetter})`;
            console.log('[Event.Drop][Feedback] 发送 success 提示:', successMsg);
            message.success({
              content: successMsg,
              key: 'drop-success',
              duration: 2,
            });

            // 视觉反馈：临时高亮状态（2 秒后自动消失）
            console.log('[Event.Drop][Feedback] 触发 visual flash 高亮:', {
              row,
              col: column,
              label: finalFieldData.fieldLabel || finalFieldData.fieldName || '',
            });
            setDropFlash({
              row,
              col: column,
              label: finalFieldData.fieldLabel || finalFieldData.fieldName || '',
            });
            if (dropFlashTimerRef.current) {
              console.log('[Event.Drop][Feedback] 清除上一次的 flash 定时器');
              clearTimeout(dropFlashTimerRef.current);
            }
            dropFlashTimerRef.current = setTimeout(() => {
              console.log('[Event.Drop][Feedback] flash 高亮定时器到期，清除高亮');
              setDropFlash(null);
              dropFlashTimerRef.current = null;
            }, 2000);

            // 清理待放置状态
            console.log('[Event.Drop][Cleanup] 清理 pendingField 状态');
            setPendingField(null);
            (window as any).__pendingField = null;
            console.log('[Event.Drop][Cleanup] ✅ pendingField 已清理');

            console.log('[Event.Drop][Callback] ====== 结束（放置成功 ✅）======');
          } catch (e) {
            const error = e as Error;
            console.error('[Event.Drop][Execute] ❌ handleFieldDrop 抛出异常:', {
              name: error.name,
              message: error.message,
              stack: error.stack?.substring(0, 500),
              field: finalFieldData?.fieldLabel || finalFieldData?.fieldName || '(unknown)',
              target: `(${rowNum}, ${colLetter})`,
            });
            message.error({
              content: `字段放置失败：${error.message || '未知错误'}`,
              key: 'drop-error',
              duration: 3,
            });
            console.log('[Event.Drop][Callback] ====== 结束（执行异常 ❌）======');
          }
        });

        // 保存清理函数
        console.log('[Event.Drop][Dispose] 保存 disposable 清理函数');
        dropDisposeRef.current = () => {
          console.log('[Event.Drop][Dispose] 执行 disposable.dispose() 清理事件订阅');
          try {
            disposable.dispose();
            console.log('[Event.Drop][Dispose] ✅ disposable.dispose() 执行成功');
          } catch (e) {
            console.warn('[Event.Drop][Dispose] disposable.dispose() 执行忽略:', e);
          }
        };

        isSubscribed = true;
        console.log('[Event.Drop][Subscribe] ✅✅✅ Event.Drop 订阅成功 ✅✅✅');
        return true;
      } catch (e) {
        const error = e as Error;
        console.error('[Event.Drop][Subscribe] ❌ 订阅 Event.Drop 抛出异常:', {
          name: error.name,
          message: error.message,
          stack: error.stack?.substring(0, 500),
        });
        return false;
      }
    };

    // 延迟 1.5 秒等待 Univer 初始化完成
    console.log('[Event.Drop][Retry] 设置 1.5s 延迟后首次尝试订阅');
    const initialTimer = setTimeout(() => {
      console.log('[Event.Drop][Retry] 1.5s 延迟到期，首次尝试 doSubscribe');
      if (!doSubscribe()) {
        // 首次订阅失败，每 500ms 轮询重试，最多 30 次（15 秒）
        console.log('[Event.Drop][Retry] 首次订阅失败，启动轮询重试（每 500ms，最多 30 次）');
        let retryCount = 0;
        retryTimer = setInterval(() => {
          retryCount++;
          console.log(`[Event.Drop][Retry] 第 ${retryCount}/30 次重试...`);
          if (retryCount > 30) {
            clearInterval(retryTimer);
            console.error('[Event.Drop][Retry] ❌ 重试 30 次后仍未就绪，放弃订阅');
            console.log('[Event.Drop][Retry] 最终诊断信息:', {
              hasFAPI: !!(window as any).__univerFAPI,
              hasUniverGrid: !!(window as any).univerExcelGrid,
              fAPIDetail: (window as any).__univerFAPI ? {
                hasEvent: !!((window as any).__univerFAPI.Event),
                hasAddEvent: typeof (window as any).__univerFAPI.addEvent === 'function',
              } : 'N/A',
              univerGridDetail: (window as any).univerExcelGrid ? {
                methods: Object.keys((window as any).univerExcelGrid),
              } : 'N/A',
            });
            return;
          }
          if (doSubscribe()) {
            console.log(`[Event.Drop][Retry] ✅ 第 ${retryCount} 次重试订阅成功`);
            clearInterval(retryTimer);
          } else {
            console.log(`[Event.Drop][Retry] 第 ${retryCount} 次重试仍未成功`);
          }
        }, 500);
      }
    }, 1500);

    // 清理
    return () => {
      console.log('[Event.Drop][Lifecycle] useEffect 清理函数执行');
      console.log('[Event.Drop][Lifecycle] 清理 initialTimer');
      clearTimeout(initialTimer);
      if (retryTimer) {
        console.log('[Event.Drop][Lifecycle] 清理 retryTimer');
        clearInterval(retryTimer);
      }
      if (dropDisposeRef.current) {
        console.log('[Event.Drop][Lifecycle] 执行事件订阅清理');
        dropDisposeRef.current();
        dropDisposeRef.current = null;
      }
      if (dropFlashTimerRef.current) {
        console.log('[Event.Drop][Lifecycle] 清理 dropFlash 定时器');
        clearTimeout(dropFlashTimerRef.current);
        dropFlashTimerRef.current = null;
      }
      console.log('[Event.Drop][Lifecycle] useEffect 清理完成');
    };
  }, [message]); // message 来自 antd App.useApp()，引用稳定
  */

  // ──────────────────────────────────────────────
  // 撤销 / 重做：委托给表格侧 Univer 内置 Undo/RedoCommand
  // ──────────────────────────────────────────────
  const handleUndo = () => {
    const api = (window as any).univerExcelGrid;
    if (!api || typeof api.undo !== 'function') {
      message.info('撤销功能开发中');
      return;
    }
    try { api.undo(); } catch (e) { console.warn('[Undo] 调用失败:', e); }
  };
  const handleRedo = () => {
    const api = (window as any).univerExcelGrid;
    if (!api || typeof api.redo !== 'function') {
      message.info('重做功能开发中');
      return;
    }
    try { api.redo(); } catch (e) { console.warn('[Redo] 调用失败:', e); }
  };

  // ──────────────────────────────────────────────
  // 导出布局为 JSON（参照迁移文档 JSON 格式）
  // ──────────────────────────────────────────────
  const handleExport = useCallback(() => {
    const univerGrid = (window as any).univerExcelGrid;
    if (!univerGrid) {
      message.warning('Excel组件未初始化');
      return;
    }
    const data = univerGrid.saveLayoutData();
    if (!data) return;

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `layout-${formId || 'unknown'}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    message.success('布局导出成功');
  }, [formId]);

  // ──────────────────────────────────────────────
  // 导入布局 JSON
  // ──────────────────────────────────────────────
  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e: any) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        setLayoutData(parsed);
        message.success('布局导入成功，请切换工作表刷新');
      } catch {
        message.error('无效的 JSON 文件');
      }
    };
    input.click();
  }, []);

  // ──────────────────────────────────────────────
  // 把设计器操作注册到 Univer 原生 Ribbon
  // univer 初始化是异步的（window.__univerFAPI 由 UniverExcelGrid 就绪后挂载），故轮询等待再注册。
  // 表单 / 明细表选项变化时重新注册，保证「插入明细表」菜单项与当前表单一致。
  // ──────────────────────────────────────────────
  // 插入明细表：在主表活动单元格写入标记并打开对应子画布（顶部工具条与页面按钮共用）
  // 声明前置到 ribbon 注册之前，避免渲染时读取触发 TDZ（Cannot access before initialization）。
  const handleInsertDetailTable = useCallback(
    (idx: number) => {
      const grid = (window as any).univerExcelGrid;
      if (!grid || typeof grid.insertDetailMarker !== 'function') {
        message.warning('请先在主表画布中选中一个单元格');
        return;
      }
      const ok = grid.insertDetailMarker(idx);
      // 当前在页签画布里插的标记 → 明细子画布归属该页签；否则归属主表
      if (ok) openDetailCanvas(idx, detailOwnerTabId ?? editingTabId);
    },
    [message, openDetailCanvas, detailOwnerTabId, editingTabId],
  );

  const ribbonOptsRef = useRef<any>(null);
  ribbonOptsRef.current = {
    onSave: handleSave,
    onPreview: handlePreview,
    onImport: handleImport,
    onExport: handleExport,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onFieldAttr: handleFieldAttrChange,
    onFieldOnlyShow: () => handleFieldOnlyShowToggle(!onlyShowActive),
    onInsertDetail: handleInsertDetailTable,
    detailOptions: detailTableOptions,
  };
  // 同步给 ribbonRegistry：原生 ribbon 的命令回调只转发到「最新」处理器，
  // 避免弹窗重开后仍调到上一个已卸载实例的 handleSave（点了没反应/不保存）。
  setDesignerRibbonOptions(ribbonOptsRef.current);

  // 子画布（标签页/明细表）注册自定义 ribbon 用的选项：直接复用主画布的完整处理器。
  // 注意 registerDesignerRibbon 会把 opts 写入模块级 latestOpts（所有实例的 ribbon 命令回调共用），
  // 若在这里把部分 handler 置空，会连带把主画布 ribbon 的「预览/导入/导出」等回调也变成 no-op。
  // 子画布点「模板」页签里的预览/导入/导出作用于整个表单，语义可接受且不会破坏任何功能。
  const subCanvasRibbonOpts = ribbonOptsRef.current;

  // 原生 ribbon 注册结果。registerDesignerRibbon 改为直接通过暴露的
  // IMenuManagerService + ICommandService 注册（绕过 Facade 实例不一致问题），
  // 注册成功即原生 ribbon 出现「模板/格式/插入/字段属性/明细表」5 个页签（紧贴「开始」后）。
  // 成功后隐藏 React 工具条（避免双工具条）；10s 内仍失败则保留 React 工具条兜底。
  const [nativeRibbonReady, setNativeRibbonReady] = useState<boolean>(false);
  const [nativeRibbonFailed, setNativeRibbonFailed] = useState<boolean>(false);

  useEffect(() => {
    resetDesignerRibbon();
    setNativeRibbonReady(false);
    setNativeRibbonFailed(false);
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      const ok = registerDesignerRibbon(ribbonOptsRef.current);
      if (ok) {
        setNativeRibbonReady(true);
        clearInterval(timer);
      } else if (tries > 20) {
        // 10s 内仍未注册成功 → 判定不可用，回退 React 工具条
        setNativeRibbonFailed(true);
        clearInterval(timer);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [formId, detailTableOptions]);

  // ──────────────────────────────────────────────
  // 页面按钮配置
  // ──────────────────────────────────────────────
  const pageExtra = [
    ...(pendingField
      ? [
          <Button
            key="clear-pending"
            danger
            icon={<UndoOutlined />}
            onClick={clearPendingField}
          >
            取消放置: {pendingField.fieldLabel}
          </Button>,
        ]
      : []),
    <Dropdown
      key="insert-detail"
      disabled={detailTableOptions.length === 0}
      menu={{
        disabled: detailTableOptions.length === 0,
        items: detailTableOptions.map((o) => ({
          key: String(o.idx),
          label: `明细表${o.idx}（${o.count} 字段）`,
          disabled: usedDetailSet.has(o.idx),
          onClick: () => handleInsertDetailTable(o.idx),
        })),
      }}
    >
      <Button icon={<TableOutlined />} disabled={detailTableOptions.length === 0}>
        插入明细表
      </Button>
    </Dropdown>,
    <Divider key="detail-divider" orientation="vertical" style={{ height: 24, margin: '0 8px' }} />,
    <Button key="save" type="primary" icon={<SaveOutlined />} onClick={handleSave} loading={saving}>
      保存
    </Button>,
    <Button key="preview" icon={<EyeOutlined />} onClick={handlePreview}>
      预览
    </Button>,
    <Button key="import" icon={<UploadOutlined />} onClick={handleImport}>
      导入
    </Button>,
    <Button key="export" icon={<DownloadOutlined />} onClick={handleExport}>
      导出
    </Button>,
    <Button key="undo" icon={<UndoOutlined />} onClick={handleUndo} disabled={!canUndo}>
      撤销
    </Button>,
    <Button key="redo" icon={<RedoOutlined />} onClick={handleRedo} disabled={!canRedo}>
      重做
    </Button>,
    // 字段属性按钮（参照 既有规范 excel 设计器）
    <Divider key="field-attr-divider" orientation="vertical" style={{ height: 24, margin: '0 8px' }} />,
    <Tooltip key="readonly-tooltip" title="设置字段为只读">
      <Button
        key="readonly"
        icon={<LockOutlined />}
        type={fieldAttr === 'readonly' ? 'primary' : 'default'}
        disabled={fieldAttrDisabled}
        onClick={() => handleFieldAttrChange('readonly')}
      >
        只读
      </Button>
    </Tooltip>,
    <Tooltip key="editable-tooltip" title="设置字段为可编辑">
      <Button
        key="editable"
        icon={<EditOutlined />}
        type={fieldAttr === 'editable' ? 'primary' : 'default'}
        disabled={fieldAttrDisabled}
        onClick={() => handleFieldAttrChange('editable')}
      >
        编辑
      </Button>
    </Tooltip>,
    <Tooltip key="required-tooltip" title="设置字段为必填">
      <Button
        key="required"
        icon={<CheckCircleOutlined />}
        type={fieldAttr === 'required' ? 'primary' : 'default'}
        disabled={fieldAttrDisabled}
        onClick={() => handleFieldAttrChange('required')}
      >
        必填
      </Button>
    </Tooltip>,
    <Tooltip key="hidden-tooltip" title="设置字段为不显示（运行时不渲染该字段）">
      <Button
        key="hidden"
        icon={<EyeInvisibleOutlined />}
        type={fieldAttr === 'hidden' ? 'primary' : 'default'}
        disabled={fieldAttrDisabled}
        onClick={() => handleFieldAttrChange('hidden')}
      >
        不显示
      </Button>
    </Tooltip>,
    <Tooltip key="onlyshow-tooltip" title="禁止手工编辑（显示但不可手动修改，仅可编辑/必填字段可设）">
      <Button
        key="onlyshow"
        icon={<StopOutlined />}
        type={onlyShowActive ? 'primary' : 'default'}
        disabled={fieldAttrDisabled || (fieldAttr !== 'editable' && fieldAttr !== 'required')}
        onClick={() => handleFieldOnlyShowToggle(!onlyShowActive)}
      >
        禁止手工编辑
      </Button>
    </Tooltip>,
  ];

  // ──────────────────────────────────────────────
  // 单工作表画布：表单布局只用一个 sheet（按excelMain 单画布）。
  // 原先 Sheet1/Sheet2 双 tab 会各挂一个 UniverExcelGrid 实例，
  // 两个实例都会写 window.univerExcelGrid（后者覆盖前者）导致拖放/属性作用到错误实例，故只保留 Sheet1。
  // pendingField 用于「选中字段后点击单元格放置」。
  // ──────────────────────────────────────────────
  const gridNode = (
    <UniverExcelGrid
      sheetName="Sheet1"
      layoutData={layoutData}
      onLayoutChange={handleLayoutChange}
      formId={formId || undefined}
      customFunctions={customFunctions}
      allFieldDefs={fieldDefs}
      pendingField={selectedField || (window as any).__pendingField}
      hoveredField={hoveredField}
      autoInitConfig={
        props.autoInitConfig
          ? { ...props.autoInitConfig, title: props.autoInitConfig.title || `${props.formName || '表单'}显示模板` }
          : undefined
      }
      onDetailMarkerOpen={openDetailCanvas}
      onDetailMarkerRemoved={handleDetailMarkerRemoved}
      onCellDoubleClick={handleCellDoubleClick}
    />
  );

  const stageHeight = props.embedded ? '100%' : 'calc(100vh - 200px)';
  const stage = (
    <Spin spinning={loading} style={{ display: 'block', height: '100%' }}>
      <div style={{ display: 'flex', height: stageHeight, minHeight: 0, overflow: 'hidden' }}>
            {/* 左侧字段面板 */}
            <div style={{ width: 250, minWidth: 250, borderRight: '1px solid #f0f0f0', overflow: 'auto' }}>
              <FieldPalette
                onFieldSelect={handleFieldSelect}
                onFieldHover={handleFieldHover}
                formId={formId || undefined}
                usedFieldKeys={usedFieldKeys}
                allowedFieldIds={props.allowedFieldIds}
              />
            </div>

            {/* 左侧固定表单效果预览：只在右侧一次操作完成后刷新，不随画布滚动 */}
            <AreaStylePreviewPanel
              layoutData={previewPanelData}
              formId={formId}
              collapsed={previewPanelCollapsed}
              onCollapsedChange={handlePreviewPanelCollapsed}
              onRefresh={refreshPreviewPanel}
            />

            {/* 中间 Univer Excel 区域 */}
            <div style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '16px' }}>
              <Card style={{ minWidth: 0 }}>
                {/* 布局类型切换：按「编辑 / 显示 / 监控 / 打印」分别设计与保存布局（自有值）。
                    读取与保存均带上 layoutType，后端按 (form_id, layout_type, node_key) 回退取布局。 */}
                {!props.hideLayoutTypeSelect && (
                  <Space style={{ marginBottom: 8 }} align="center">
                    <span style={{ fontSize: 13, color: '#666' }}>布局类型</span>
                    <Select
                      size="small"
                      style={{ width: 170 }}
                      value={layoutType}
                      onChange={(v: number) => {
                        if (props.layoutType == null) setLayoutType(v);
                        // 立即以新类型重新加载（typeOverride 规避闭包读到切换前的旧值）
                        loadFormLayout(true, v);
                      }}
                      options={LAYOUT_TYPES.map((t) => ({ label: t.label, value: t.value }))}
                    />
                  </Space>
                )}
                {/* 操作区：模板 / 格式 / 插入 / 字段属性 / 明细表。
                    优先用 Univer 原生 Ribbon（registerDesignerRibbon 注册的「模板/格式/插入/字段属性/明细表」
                    5 个页签，紧贴原生「开始」之后）；原生注册成功时本 React 工具条隐藏（仅保留弹窗承载），
                    失败/未就绪时回退为本 React 工具条。 */}
                <ExcelRibbon
                  saving={saving}
                  onSave={handleSave}
                  layoutScript={layoutScript}
                  onSaveLayoutScript={handleSaveLayoutScript}
                  onPreview={handlePreview}
                  onImport={handleImport}
                  onExport={handleExport}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  fieldAttr={fieldAttr}
                  fieldAttrDisabled={fieldAttrDisabled}
                  onFieldAttrChange={handleFieldAttrChange}
                  onlyShowActive={onlyShowActive}
                  onFieldOnlyShowToggle={handleFieldOnlyShowToggle}
                  detailTableOptions={detailTableOptions}
                  fieldOptions={fieldOptions}
                  onInsertDetail={handleInsertDetailTable}
                  // 原生 ribbon 不可用时（注册失败）回退显示，保证操作入口不丢
                  visible={!nativeRibbonReady || nativeRibbonFailed}
                />

                {gridNode}

                {/* 拖拽放置成功后的临时高亮反馈 */}
                {dropFlash && (
                  <div
                    style={{
                      position: 'fixed',
                      bottom: 24,
                      right: 24,
                      zIndex: 1050,
                      padding: '10px 20px',
                      borderRadius: 6,
                      background: '#f6ffed',
                      border: '1px solid #b7eb8f',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
                      fontSize: 14,
                      color: '#389e0d',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      animation: 'fadeIn 0.3s ease',
                    }}
                  >
                    <CheckCircleOutlined style={{ fontSize: 18 }} />
                    <span>
                      字段 <strong>{dropFlash.label}</strong> 已放置到
                      单元格 <strong>({dropFlash.row + 1}, {String.fromCharCode(65 + dropFlash.col)})</strong>
                    </span>
                  </div>
                )}
              </Card>
            </div>

            {/* 右侧：表单结构（主表/明细表层级 + 字段属性三态 + 删除字段）+ 字段属性配置 */}
            <div style={{ width: 320, minWidth: 320, borderLeft: '1px solid #f0f0f0', overflow: 'auto' }}>
              <div style={{ padding: '10px 12px', borderBottom: '1px solid #f0f0f0' }}>
                <LayoutStructurePanel
                  mainLayout={editingTabId ? (tabLayouts[editingTabId] || {}) : layoutData}
                  detailLayouts={editingTabId ? (tabDetailLayouts[editingTabId] || {}) : detailLayouts}
                  detailIndexes={detailTableOptions.map((o) => o.idx)}
                  editingDetail={editingDetail}
                  onOpenDetail={(idx) => openDetailCanvas(idx, editingTabId)}
                  onDeleteField={handleStructureDelete}
                  // 明细表组属性按「formId + 明细表序号」读写（设计器只有 formId）
                  formId={formId}
                />
              </div>
              <PropertyPanel selectedField={selectedField} onFieldAttrChange={handlePanelFieldAttrChange} fieldOptions={fieldOptions} onElementConfigChange={handleElementConfigChange} onFormulaConfigChange={handleFormulaConfigChange} onOpenFormulaDialog={handleOpenFormulaFromPanel} />
            </div>
          </div>
        </Spin>
  );

  return (
    <DndProvider backend={HTML5Backend}>
      {props.embedded ? (
        <div style={{ height: '100%' }}>{stage}</div>
      ) : (
        <PageContainer title="Excel 设计器" extra={pageExtra}>
          {stage}
        </PageContainer>
      )}

      {/* 表单预览弹窗 */}
      <ExcelPreview
        layoutData={previewData}
        open={previewVisible}
        onClose={() => setPreviewVisible(false)}
        title="表单预览"
        formId={formId}
      />

      {/* 明细表子画布：点击主表「明细表标记」或工具栏「插入明细表」打开，
          使用独立的 UniverExcelGrid 实例编辑该明细表的 Excel 布局 */}
      <Modal
        open={editingDetail !== null}
        // 关闭 antd Modal 的焦点锁定：Univer 下拉是挂到 body 的 Radix Portal，
        // focus trap 会把焦点抢回 Modal 内，Radix 判定 focusOutside → 下拉一开即关。
        // 必须走 focusable.trap（antd Modal.js 末尾会用 mergedFocusable.trap 覆盖 restProps）。
        focusable={{ trap: false }}
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <TableOutlined style={{ color: '#1677ff' }} />
            <span style={{ color: '#999' }}>
              {detailOwnerTabId
                ? (tabEditor?.group.tabs.find((t) => t.id === detailOwnerTabId)?.name || detailOwnerTabId)
                : '主表'}
            </span>
            <span style={{ color: '#999' }}>/</span>
            <ApartmentOutlined style={{ color: '#13c2c2' }} />
            <strong>明细表{editingDetail ?? ''}</strong>
            <span style={{ color: '#999', fontWeight: 400, fontSize: 12 }}>
              （本表字段可在右侧「表单结构」中设属性 / 删除）
            </span>
          </span>
        }
        width="92%"
        style={{ top: 24 }}
        footer={
          <Space>
            <Button onClick={closeDetailCanvas}>{detailOwnerTabId ? '返回页签' : '返回主表'}</Button>
            <Button type="primary" onClick={closeDetailCanvas}>
              完成
            </Button>
          </Space>
        }
        onCancel={closeDetailCanvas}
        destroyOnHidden
        mask={{ closable: false }}
      >
        {editingDetail !== null && (
          <div style={{ display: 'flex', height: '72vh' }}>
            {/* 左侧字段面板：仅显示该明细表的字段 */}
            <div style={{ width: 250, borderRight: '1px solid #f0f0f0', overflow: 'auto' }}>
              <FieldPalette
                onFieldSelect={handleFieldSelect}
                onFieldHover={handleFieldHover}
                formId={formId || undefined}
                usedFieldKeys={detailUsedFieldKeys}
                allowedFieldIds={props.allowedFieldIds}
                detailTableFilter={editingDetail}
              />
            </div>

            {/* 中间明细表 Excel 画布 */}
            <div style={{ flex: 1, overflow: 'auto', padding: '16px' }}>
              <Card>
                <UniverExcelGrid
                  key={`${detailOwnerTabId || 'main'}_${editingDetail}`}
                  isDetailCanvas
                  ribbonOptions={subCanvasRibbonOpts}
                  detailTableFilterIdx={editingDetail}
                  sheetName="Sheet1"
                  // 页签里打开明细表 → 用该页签自己的明细布局，不共享主表 detailTables
                  layoutData={detailOwnerTabId
                    ? (tabDetailLayouts[detailOwnerTabId]?.[editingDetail as number] || {})
                    : (detailLayouts[editingDetail as number] || {})}
                  onLayoutChange={(data: any) => {
                    if (detailOwnerTabId) {
                      getTabDetailLayoutChange(detailOwnerTabId, tabCanvasVersion)(editingDetail as number, data);
                    } else {
                      getDetailLayoutChange(editingDetail as number)(data);
                    }
                  }}
                  formId={formId || undefined}
                  customFunctions={customFunctions}
                  allFieldDefs={fieldDefs}
                  pendingField={selectedField || (window as any).__pendingField}
                  hoveredField={hoveredField}
                  // 子画布双击公式格同样要打开公式弹窗
                  onCellDoubleClick={handleCellDoubleClick}
                />
              </Card>
            </div>

            {/* 右侧属性面板 */}
            <div style={{ width: 300, borderLeft: '1px solid #f0f0f0', overflow: 'auto' }}>
              <PropertyPanel selectedField={selectedField} onFieldAttrChange={handlePanelFieldAttrChange} fieldOptions={fieldOptions} onElementConfigChange={handleElementConfigChange} onFormulaConfigChange={handleFormulaConfigChange} onOpenFormulaDialog={handleOpenFormulaFromPanel} />
            </div>
          </div>
        )}
      </Modal>
    {/* 标签页编辑（按：双击标签页单元格 → 展开页签编辑面；
          每个标签页是一张独立 Excel 布局，用独立 UniverExcelGrid 实例编辑） */}
      <Modal
        open={tabEditor !== null}
        // 同明细表子画布：关闭焦点锁定，保证 Radix Portal 下拉能正常保持打开
        focusable={{ trap: false }}
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: '#999' }}>主表</span>
            <span style={{ color: '#999' }}>/</span>
            <strong>{tabEditor?.group.containerName || '标签页'}</strong>
            <span style={{ color: '#999', fontWeight: 400, fontSize: 12 }}>
              （双击单元格进入；每个标签页是一张独立 Excel 布局）
            </span>
          </span>
        }
        width="92%"
        style={{ top: 24 }}
        footer={
          <Space>
            <Button onClick={closeTabEditor}>返回主表</Button>
            <Button type="primary" onClick={closeTabEditor}>
              完成
            </Button>
          </Space>
        }
        onCancel={closeTabEditor}
        destroyOnHidden
        mask={{ closable: false }}
      >
        {tabEditor && (
          <div>
            <TabEditor
              group={tabEditor.group}
              activeIndex={Math.max(
                0,
                Math.min(editingTabId ? tabEditor.group.tabs.findIndex((t) => t.id === editingTabId) : 0,
                  tabEditor.group.tabs.length - 1),
              )}
              onSelect={(i) => {
                const id = tabEditor.group.tabs[i]?.id;
                setEditingTabId(id || null);
              }}
              onAdd={handleAddTab}
              onRename={handleRenameTab}
              onDelete={handleDeleteTab}
              onSetDefault={handleSetDefaultTab}
              onMove={handleMoveTab}
              onSettingsChange={(patch) => updateTabGroup({ ...tabEditor.group, ...patch })}
              onEditContent={() => {
                const id =
                  editingTabId ||
                  tabEditor.group.tabs[Math.min(tabEditor.group.defShow, tabEditor.group.tabs.length - 1)]?.id;
                if (id) setEditingTabId(id);
              }}
              onInitializeContent={handleInitTabContent}
              onClearContent={handleClearTabContent}
            />
            {editingTabId && (
              <div style={{ display: 'flex', height: '58vh' }}>
                {/* 左侧字段面板 */}
                <div style={{ width: 250, borderRight: '1px solid #f0f0f0', overflow: 'auto' }}>
                  <FieldPalette
                    onFieldSelect={handleFieldSelect}
                    onFieldHover={handleFieldHover}
                    formId={formId || undefined}
                    usedFieldKeys={tabUsedFieldKeys}
                    allowedFieldIds={props.allowedFieldIds}
                  />
                </div>
                {/* 中间：该标签页的独立 Excel 画布 */}
                <div style={{ flex: 1, overflow: 'auto', padding: '8px' }}>
                  <Card>
                    <UniverExcelGrid
                      key={`${editingTabId}_${tabCanvasVersion}`}
                      isDetailCanvas
                      // 页签是独立数据，不继承主画布/其它页签的（fx）标记
                      inheritFormulaTargets={false}
                      ribbonOptions={subCanvasRibbonOpts}
                      sheetName="Sheet1"
                      layoutData={tabLayouts[editingTabId] || {}}
                      onLayoutChange={getTabLayoutChange(editingTabId, tabCanvasVersion)}
                      formId={formId || undefined}
                      customFunctions={customFunctions}
                      pendingField={selectedField || (window as any).__pendingField}
                      hoveredField={hoveredField}
                      // 页签里的明细表标记 → 打开/删除该页签自己的明细表画布
                      onDetailMarkerOpen={(idx) => openDetailCanvas(idx, editingTabId)}
                      onDetailMarkerRemoved={(idx) => editingTabId && handleTabDetailMarkerRemoved(editingTabId, idx)}
                      // 页签画布双击公式格也要打开公式弹窗
                      onCellDoubleClick={handleCellDoubleClick}
                    />
                  </Card>
                </div>
                {/* 右侧属性面板 */}
                <div style={{ width: 300, borderLeft: '1px solid #f0f0f0', overflow: 'auto' }}>
                  <PropertyPanel
                    selectedField={selectedField}
                    onFieldAttrChange={handlePanelFieldAttrChange}
                    fieldOptions={fieldOptions}
                    onElementConfigChange={handleElementConfigChange}
                    onFormulaConfigChange={handleFormulaConfigChange}
                    onOpenFormulaDialog={handleOpenFormulaFromPanel}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
      {/* 双击元素格（图片/文本/链接/多语言/Iframe/说明/条码/门户等）弹出的属性编辑框 */}
      <ElementConfigModal
        open={!!elementEditor}
        title={elementEditor ? `编辑「${elementEditor.def?.label ?? ''}」` : ''}
        fields={elementEditor?.def?.fields || []}
        values={elementEditor?.values || {}}
        onChange={(next) => setElementEditor((prev) => (prev ? { ...prev, values: next } : prev))}
        onOk={submitElementEdit}
        onCancel={() => setElementEditor(null)}
      />
      {/* 既有规范 风格「插入公式」弹框：由「插入 → 公式」按钮或双击公式格触发 */}
      <FormulaDialog
        open={!!formulaDialog}
        hidden={formulaPickingHidden}
        initial={formulaDialog ? { expr: formulaDialog.expr, cfg: formulaDialog.cfg, list: formulaDialog.list } : null}
        fieldOptions={fieldOptions}
        dataFields={formulaFields}
        pickedRef={formulaPickedRef}
        onCancel={() => { setFormulaDialog(null); setFormulaPickingHidden(false); setFormulaPickedRef(null); }}
        onSave={handleFormulaDialogSave}
        onClear={handleFormulaDialogClear}
        onPickCell={handleFormulaPickCell}
        customFunctions={customFunctions}
        onManageCustomFunctions={() => setCustomFuncManagerOpen(true)}
      />
      <CustomFunctionDialog
        open={customFuncManagerOpen}
        formId={formId}
        onClose={() => setCustomFuncManagerOpen(false)}
        onSaved={loadCustomFunctions}
      />
    </DndProvider>
  );
};

const ExcelDesign: React.FC<ExcelDesignProps> = (props) => (
  <App>
    <ExcelDesignContent {...props} />
  </App>
);

export default ExcelDesign;
