import {
  SaveOutlined,
  PlusOutlined,
  DeleteOutlined,
  EyeOutlined,
  CodeOutlined,
  MenuOutlined,
  HolderOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  LinkOutlined,
  KeyOutlined,
  AppstoreOutlined,
  CloseOutlined,
  DownOutlined,
} from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-components';
import { useNavigate, useSearchParams } from '@umijs/max';
import {
  Button,
  Card,
  message,
  Modal,
  Tabs,
  Input,
  Select,
  TreeSelect,
  InputNumber,
  Switch,
  Space,
  Tag,
  Tooltip,
  Table,
  Row,
  Col,
  Divider,
  Empty,
  Alert,
} from 'antd';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { formApi, fieldApi, fieldOptionApi, workflowBillApi } from '@/services/formmode';
import { confirmFormVersion, previewFormVersion } from '@/services/formmode/formVersionApi';
import { formForeignKeyApi, formIndexApi } from '@/services/formmode/dbConfigApi';
import { getFormDir, listModeDirs, moveFormToDir, type ModeDir } from '@/services/formmode/modeDirApi';
import type {
  WorkflowBill,
  FieldDefinitionFormData,
  FieldOption,
  FormForeignKey,
  FormIndex,
} from '@/services/formmode/typings';
import BrowserTypePreview from './components/BrowserTypePreview';
import BrowserTypePicker from './components/BrowserTypePicker';
import FieldOptionManager from '../FieldManage/components/FieldOptionManager';
// 字段类型编码与文案统一走公共模块，禁止本页再维护副本
import {
  getBrowserTypeLabel,
  getDbTypeByFieldType as getSharedDbTypeByFieldType,
  getFieldHtmlTypeOptions,
  getFieldTypeLabel as getSharedFieldTypeLabel,
  getFieldTypeOptions,
  resolveBrowserType,
} from '@/components/FormMode/fieldTypes';

// ==================== 浏览按钮类型 ====================
// 映射已上移到共享模块（上方 import），此处不再重复定义，避免显示与下拉、预览页不一致。

// 导入 @dnd-kit 拖拽排序相关组件
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const { TabPane } = Tabs;

// 拖拽手柄上下文：将 setActivatorNodeRef/attributes/listeners 传递给列渲染器
interface DragHandleValue {
  setActivatorNodeRef: (node: HTMLElement | null) => void;
  attributes: Record<string, any>;
  listeners?: any;
}
const DragHandleContext = React.createContext<DragHandleValue | null>(null);

// ==================== 可编辑单元格组件 ====================
// 使用本地状态管理输入，只在失焦时更新父组件，避免每次按键都触发重新渲染导致焦点丢失

interface EditableCellProps {
  value: string | undefined;
  record: any;
  index: number;
  field: string;
  onChange: (index: number, field: string, value: any) => void;
  disabled?: boolean;
}

const EditableCell: React.FC<EditableCellProps> = ({ value, record, index, field, onChange, disabled }) => {
  const [localValue, setLocalValue] = useState<string>(value || '');
  const localValueRef = useRef(localValue);

  // 缓存最新值，供 onBlur 使用
  useEffect(() => {
    localValueRef.current = localValue;
  }, [localValue]);

  // 当外部 value 变化时同步（如重置、加载新数据）
  useEffect(() => {
    setLocalValue(value || '');
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let newValue = e.target.value;

    // 如果是字段编码（fieldName），只允许字母、数字和下划线
    if (field === 'fieldName') {
      newValue = newValue.replace(/[^a-zA-Z0-9_]/g, '');
    }

    setLocalValue(newValue);
  };

  const handleBlur = () => {
    // 失焦时通知父组件更新数据
    onChange(index, field, localValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // 回车键也触发保存
    if (e.key === 'Enter') {
      onChange(index, field, localValue);
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const handleFocus = (e: React.FocusEvent) => {
    e.stopPropagation();
  };

  const handleMouseDownCapture = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <Input
      value={localValue}
      size="small"
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
      onFocus={handleFocus}
      onMouseDownCapture={handleMouseDownCapture}
      placeholder={field === 'fieldName' ? '字段编码（字母、数字、下划线）' : '字段名称'}
      bordered={true}
      style={{ padding: '0 8px' }}
      disabled={disabled || Number(record.isSystemField) === 1}
    />
  );
};

// ==================== 可拖拽表格行组件 ====================

interface DragableTableRowProps {
  index: number;
  children: React.ReactNode;
  idPrefix?: string; // 拖拽 id 前缀，主表默认 'field'，明细表用 'detail-field'
}

const DragableTableRow: React.FC<DragableTableRowProps> = ({ index, children, idPrefix = 'field' }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: `${idPrefix}-${index}` });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const contextValue: DragHandleValue = { setActivatorNodeRef, attributes, listeners };

  return (
    <DragHandleContext.Provider value={contextValue}>
      <tr ref={setNodeRef} style={style}>
        {children}
      </tr>
    </DragHandleContext.Provider>
  );
};

// 拖拽手柄子组件（在组件内调用 useContext，规避 Hooks 规则）
const DragHandle: React.FC<{ index: number }> = ({ index }) => {
  const ctx = React.useContext(DragHandleContext);
  if (!ctx) {
    return (
      <span>
        <HolderOutlined style={{ cursor: 'grab', color: '#999', marginRight: 6 }} />
        {index + 1}
      </span>
    );
  }
  const { setActivatorNodeRef, attributes, listeners } = ctx;
  return (
    <span ref={setActivatorNodeRef} {...attributes} {...listeners} style={{ cursor: 'grab', color: '#999', marginRight: 6 }}>
      <HolderOutlined />
      {index + 1}
    </span>
  );
};

/**
 * 低代码表设计器主页面
 * 支持可视化配置数据库表和字段，拖拽排序，实时预览
 */
export interface TableDesignProps {
  /** 内嵌模式：直接指定要设计的表单ID（优先于 URL 的 ?id=） */
  formId?: string;
  /** 内嵌模式：不渲染 PageContainer 外框、不做路由跳转 */
  embedded?: boolean;
  /** 内嵌模式：保存成功回调（回传表单ID） */
  onSaved?: (id?: string) => void;
  /** 内嵌模式：点击「关闭」回调 */
  onClose?: () => void;
  /** 新建表名来源：flow=flowtable_main_，mode=modetable_main_（优先于 URL ?source=） */
  source?: string;
  /** 新建模式下的表单名称默认值（流程侧从「路径名称」带入） */
  defaultFormName?: string;
}

const TableDesign: React.FC<TableDesignProps> = ({
  formId: formIdProp,
  embedded,
  onSaved,
  onClose,
  source: sourceProp,
  defaultFormName,
}) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // 内嵌模式下由 props 传入表单ID，否则沿用 URL 上的 ?id=
  const resolvedId = formIdProp ?? searchParams.get('id') ?? null;
  // 来源：flow=流程设计（flowtable_main_），mode=表单建模（modetable_main_）
  const tableSource = sourceProp ?? searchParams.get('source') ?? '';
  const tablePrefix = tableSource === 'flow'
    ? 'flowtable_main_'
    : tableSource === 'mode' ? 'modetable_main_' : 'formtable_main_';
  const [saving, setSaving] = useState(false);
  const [hasTableData, setHasTableData] = useState(false);
  const [tableDataCount, setTableDataCount] = useState(0);
  const [detailDataCounts, setDetailDataCounts] = useState<Record<number, number>>({});
  const [activeTab, setActiveTab] = useState('design');
  const [loading, setLoading] = useState(false);
  const [modeDirs, setModeDirs] = useState<ModeDir[]>([]);
  const [selectedDirId, setSelectedDirId] = useState<string | undefined>();

  const modeDirTreeData = useMemo(() => {
    const byParent = new Map<string, ModeDir[]>();
    modeDirs.forEach((d) => {
      const parent = String(d.parentid ?? '0');
      byParent.set(parent, [...(byParent.get(parent) || []), d]);
    });
    const used = new Set<string>();
    const build = (parent: string): any[] => (byParent.get(parent) || []).map((d) => {
      const key = String(d.id);
      used.add(key);
      return {
        value: key,
        title: d.name || `目录${d.id}`,
        children: build(key),
      };
    });
    const roots = build('0');
    modeDirs.forEach((d) => {
      const key = String(d.id);
      if (!used.has(key)) {
        used.add(key);
        roots.push({ value: key, title: d.name || `目录${d.id}`, children: build(key) });
      }
    });
    return roots;
  }, [modeDirs]);

  // 表配置
  const [tableConfig, setTableConfig] = useState<Partial<WorkflowBill>>({
    id: '',
    formName: defaultFormName || '',
    tableName: '',
    description: '',
    status: 1 as any,
  });

  // 获取默认系统字段的辅助函数
  const getDefaultSystemFields = (): Partial<FieldDefinitionFormData>[] => {
    return [
      {
        // 系统逻辑删除标记：下拉框「是 / 否」，DB 列保持 int（1=是，0=否）
        fieldName: 'is_deleted',
        fieldLabel: '是否删除',
        fieldHtmlType: 4,
        fieldType: 1,
        fieldDbType: 'int',
        fieldLength: 0,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '0',
        sort: 0,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
        options: [
          { optionValue: '1', optionLabel: '是', listOrder: 1, isDefault: 0 },
          { optionValue: '0', optionLabel: '否', listOrder: 2, isDefault: 1 },
        ],
      },
      {
        fieldName: 'update_time',
        fieldLabel: '更新时间',
        fieldHtmlType: 7,
        fieldType: 4,
        fieldDbType: 'datetime',
        fieldLength: 0,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '',
        sort: 1,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
      {
        fieldName: 'update_user',
        fieldLabel: '更新人',
        fieldHtmlType: 3,
        fieldType: 1,
        browType: 1,
        fieldDbType: 'bigint',
        fieldLength: 128,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '',
        sort: 2,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
      {
        fieldName: 'create_dept',
        fieldLabel: '创建部门id',
        fieldHtmlType: 3,
        fieldType: 2,
        browType: 2,
        fieldDbType: 'bigint',
        fieldLength: 128,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '',
        sort: 3,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
      {
        fieldName: 'create_time',
        fieldLabel: '创建时间',
        fieldHtmlType: 7,
        fieldType: 4,
        fieldDbType: 'datetime',
        fieldLength: 0,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '',
        sort: 4,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
      {
        fieldName: 'create_user',
        fieldLabel: '创建人',
        fieldHtmlType: 3,
        fieldType: 1,
        browType: 1,
        fieldDbType: 'bigint',
        fieldLength: 128,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '',
        sort: 5,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
      {
        fieldName: 'tenant_id',
        fieldLabel: '租户编号',
        fieldHtmlType: 1,
        fieldType: 1,
        fieldDbType: 'bigint',
        fieldLength: 128,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 0,
        defaultValue: '',
        sort: 6,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
      {
        fieldName: 'id',
        fieldLabel: '主键',
        fieldHtmlType: 1,
        fieldType: 1,
        fieldDbType: 'bigint',
        fieldLength: 128,
        fieldDecimals: 0,
        isRequired: 1,
        isReadOnly: 1,
        defaultValue: '',
        sort: 7,
        status: 1,
        isSystemField: 1,
        listDisplay: 1,
        isMain: 1, // 明确标记为主表字段
      },
    ];
  };

  // 字段列表 - 默认初始化8个系统字段
  const [fields, setFields] = useState<Partial<FieldDefinitionFormData>[]>(() => getDefaultSystemFields());

  // 表中已有数据时，已存在字段只读，仅允许新增字段
  const isFieldLocked = useCallback(
    (record: any) => hasTableData && !!record?.id,
    [hasTableData],
  );

  const isDetailFieldLocked = useCallback(
    (record: any) => {
      const index = Number(record?.detailTable);
      return Number.isFinite(index) && index > 0
        && Number(detailDataCounts[index] || 0) > 0
        && !!record?.id;
    },
    [detailDataCounts],
  );

  const hasAnyTableData = hasTableData || Object.values(detailDataCounts).some((count) => count > 0);

  // 预览数据
  const [previewSql, setPreviewSql] = useState('');
  const [previewFormJson, setPreviewFormJson] = useState('');

  // 浏览按钮预览
  const [browserPreviewVisible, setBrowserPreviewVisible] = useState(false);
  const [browserPreviewField, setBrowserPreviewField] = useState<{ label: string; type: number } | null>(null);

  // 浏览按钮类型选择器（分类弹窗）
  const [typePickerVisible, setTypePickerVisible] = useState(false);
  const [pickerContext, setPickerContext] = useState<{
    index: number;
    isDetail?: boolean;
    currentType: number;
    fieldLabel: string;
    record: any;
  } | null>(null);

  // 选择框/复选框 选项配置弹窗
  const [optionModal, setOptionModal] = useState<{ open: boolean; index: number; isDetail: boolean }>({
    open: false,
    index: -1,
    isDetail: false,
  });
  const openOptionModal = (index: number, isDetail: boolean) =>
    setOptionModal({ open: true, index, isDetail });
  const closeOptionModal = () => setOptionModal({ open: false, index: -1, isDetail: false });

  // 拉取并回显选择框/复选框的选项（按 fieldId 归并）
  const attachOptionsToFields = async (formId: string) => {
    try {
      const opts = await fieldOptionApi.getByFormId(formId);
      if (!opts || opts.length === 0) return;
      const map = new Map<string, FieldOption[]>();
      opts.forEach((o: FieldOption) => {
        const k = String(o.fieldId);
        if (!map.has(k)) map.set(k, []);
        map.get(k)!.push(o);
      });
      setFields(prev =>
        prev.map(f => (map.has(String(f.id)) ? { ...f, options: map.get(String(f.id)) } : f)),
      );
      setDetailTables(prev =>
        prev.map(dt => ({
          ...dt,
          fields: dt.fields.map(f =>
            map.has(String(f.id)) ? { ...f, options: map.get(String(f.id)) } : f,
          ),
        })),
      );
    } catch (e) {
      console.error('加载字段选项失败:', e);
    }
  };

  // 主表选中行
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);

  // 明细表列表（支持多个明细表）
  const [detailTables, setDetailTables] = useState<Array<{
    key: string;
    config: Partial<WorkflowBill>;
    fields: Partial<FieldDefinitionFormData>[];
    selectedRowKeys: React.Key[];
  }>>([]);
  // 当前激活的明细表Tab
  const [activeDetailTab, setActiveDetailTab] = useState<string>('');
  // 明细表自增计数器
  const [detailTableCounter, setDetailTableCounter] = useState(0);
  // 待删除的明细表索引列表（保存时才执行实际删除）
  const [detailTablesToDelete, setDetailTablesToDelete] = useState<number[]>([]);

  // 已有表单列表（用于主表选择）
  const [existingForms, setExistingForms] = useState<WorkflowBill[]>([]);
  const [selectedSourceFormId, setSelectedSourceFormId] = useState<string>('');

  // 外键 / 索引配置
  const [foreignKeys, setForeignKeys] = useState<FormForeignKey[]>([]);
  const [indexes, setIndexes] = useState<FormIndex[]>([]);
  const [configTab, setConfigTab] = useState('db');
  const [fkScope, setFkScope] = useState(0);
  const [indexScope, setIndexScope] = useState(0);

  useEffect(() => {
    listModeDirs().then(setModeDirs).catch(() => setModeDirs([]));
  }, []);

  useEffect(() => {
    if (!resolvedId) return;
    getFormDir(resolvedId).then(setSelectedDirId).catch(() => setSelectedDirId(undefined));
  }, [resolvedId]);

  // 新建表单时，自动获取下一个表名
  useEffect(() => {
    const formId = resolvedId;
    if (!formId) {
      // 新建模式：按来源自动获取自增表名
      formApi.getNextTableName(tableSource || undefined).then((name) => {
        setTableConfig(prev => ({ ...prev, tableName: name }));
      }).catch((err) => {
        console.error('获取表名失败:', err);
      });
    }
  }, [resolvedId, tableSource]);

  // 加载已有表单列表（新建表单选主表、外键配置选主表共用）
  useEffect(() => {
    workflowBillApi.getAll().then((forms) => {
      setExistingForms(forms || []);
    }).catch((err) => {
      console.error('获取表单列表失败:', err);
    });
  }, []);

  // 加载已有表单数据
  // 使用 AbortController 防止 React 18 StrictMode 下 effect 多次执行导致数据重复
  useEffect(() => {
    const formId = resolvedId;
    if (!formId) return;

    // 每次执行前先重置状态，确保切换表单时重新加载
    setLoading(true);
    setFields([]);
    setDetailTables([]);
    setForeignKeys([]);
    setIndexes([]);

    const abortController = new AbortController();

    const loadData = async (id: string) => {
      try {
        // 0. 加载外键/索引配置（与字段配置独立，失败不阻断主流程）
        try {
          const [fkList, indexList] = await Promise.all([
            formForeignKeyApi.getByFormId(id),
            formIndexApi.getByFormId(id),
          ]);
          if (abortController.signal.aborted) return;
          setForeignKeys(fkList || []);
          setIndexes(indexList || []);
        } catch (configError) {
          console.warn('[TableDesign] 外键/索引配置加载失败:', configError);
        }

        // 1. 加载表单定义
        const formData = await formApi.getById(id);
        if (abortController.signal.aborted) return;

        if (formData) {
          setTableConfig({
            id: formData.id,
            formName: formData.formName || '',
            tableName: formData.tableName || '',
            description: formData.description || '',
            status: formData.status || 1,
          });
        }

        // 2. 检查动态表是否已有数据：有数据时仅允许新增字段
        try {
          const check = await formApi.deleteCheck(id);
          if (abortController.signal.aborted) return;
          const count = Number(check?.dataCount ?? 0);
          setTableDataCount(count);
          setHasTableData(count > 0);
          const rawDetailCounts = (check as any)?.detailDataCounts || {};
          const counts: Record<number, number> = {};
          Object.entries(rawDetailCounts).forEach(([key, value]) => {
            counts[Number(key)] = Number(value ?? 0);
          });
          setDetailDataCounts(counts);
        } catch (checkError) {
          console.warn('[TableDesign] 表数据检查失败，按空表处理:', checkError);
          setTableDataCount(0);
          setHasTableData(false);
          setDetailDataCounts({});
        }

        // 3. 加载字段定义
        const fieldsData = await fieldApi.getByFormId(id);
        if (abortController.signal.aborted) return;

        if (fieldsData && fieldsData.length > 0) {
          // 系统保留字段，不应从数据库加载（这些是系统自动创建的）
          const systemFieldNames = new Set([
            'id',
            'request_id',
            'main_id',
            'is_deleted',
            'update_time',
            'update_user',
            'create_time',
            'create_user',
            'create_dept',
            'tenant_id',
          ]);

          // 分离主表字段和明细表字段
          const mainFields: Partial<FieldDefinitionFormData>[] = [];
          const detailFieldsMap: { [key: number]: Partial<FieldDefinitionFormData>[] } = {};
          // 记录所有出现过的明细表索引，包括只有系统字段的明细表
          const allDetailTableIndices = new Set<number>();

          for (const f of fieldsData) {
            const fieldName = f.fieldName || f.field_name || f.fieldname || '';
            // 不过滤系统字段，而是记录明细表索引
            const isMain = f.isMain !== undefined ? f.isMain : (f.is_main !== undefined ? f.is_main : f.ismain);
            const detailTable = f.detailTable !== undefined ? f.detailTable : (f.detail_table !== undefined ? f.detail_table : f.detailtable);

            if (isMain === 0 && detailTable) {
              allDetailTableIndices.add(Number(detailTable));
            }

            // 过滤系统保留字段（这些字段在新建/编辑时会自动创建）
            if (systemFieldNames.has(fieldName.toLowerCase())) {
              continue;
            }

            const fieldItem: Partial<FieldDefinitionFormData> = {
              id: f.id,
              fieldName: fieldName,
              fieldLabel: f.fieldLabel || f.field_label || f.fieldlabel || f.fieldDbName || f.field_db_name || f.fielddbname || '',
              fieldHtmlType: f.fieldHtmlType ?? f.field_html_type ?? f.fieldhtmltype ?? 1,
              fieldType: f.fieldType ?? f.field_type ?? f.fieldtype ?? 1,
              browType: f.browType ?? f.browtype ?? f.browserType ?? null,
              fieldDbType: f.fieldDbType ?? f.field_db_type ?? f.fielddbtype ?? 'varchar',
              fieldLength: f.fieldLength ?? f.field_length ?? f.fieldlen ?? 255,
              fieldDecimals: f.fieldDecimals ?? f.field_decimals ?? f.decimaldigit ?? 0,
              isRequired: f.isRequired ?? f.is_required ?? f.isnull ?? 0,
              isReadOnly: f.isReadOnly ?? f.is_read_only ?? f.isreadonly ?? 0,
              defaultValue: f.defaultValue ?? f.default_value ?? f.defaultvalue ?? '',
              sort: f.sort ?? f.ds_order ?? f.dsOrder ?? 0,
              status: f.status ?? 1,
              isSystemField: f.isSystemField ?? f.is_system_field ?? f.issystemfield ?? 0,
              listDisplay: f.listDisplay ?? f.list_display ?? f.listdisplay ?? 1,
              isMain: isMain,
              detailTable: detailTable,
            };

            if (isMain === 0 && detailTable) {
              const dtIdx = Number(detailTable);
              if (!detailFieldsMap[dtIdx]) detailFieldsMap[dtIdx] = [];
              detailFieldsMap[dtIdx].push(fieldItem);
            } else {
              mainFields.push(fieldItem);
            }
          }

          // 设置主表字段（直接替换，不追加，避免重复）
          const defaultSystemFields = getDefaultSystemFields();
          setFields([...defaultSystemFields, ...mainFields]);

          // 设置明细表：合并所有明细表索引（包括只有系统字段的）
          const mainTableName = formData.tableName || 'main';
          const allIndices = new Set<number>([
            ...Array.from(allDetailTableIndices),
            ...Object.keys(detailFieldsMap).map(Number),
          ]);
          const sortedIndices = Array.from(allIndices).sort((a, b) => a - b);

          const newDetailTables: Array<{
            key: string;
            config: Partial<WorkflowBill>;
            fields: Partial<FieldDefinitionFormData>[];
            selectedRowKeys: React.Key[];
          }> = [];

          sortedIndices.forEach((dtIdx, arrayIndex) => {
            const counter = arrayIndex + 1;
            const defaultDetailFields = createDefaultDetailFields(mainTableName);
            const userDetailFields = detailFieldsMap[dtIdx] || [];
            newDetailTables.push({
              // key 使用原始的 dtIdx，保留数据库中的明细表索引
              key: `dt-${dtIdx}`,
              config: {
                id: '',
                formName: `明细表${dtIdx}`,
                tableName: `${mainTableName}_dt${dtIdx}`,
                description: '',
                status: 1,
              },
              fields: [...defaultDetailFields, ...userDetailFields],
              selectedRowKeys: [],
            });
          });

          setDetailTables(newDetailTables);
          setActiveDetailTab(newDetailTables[0]?.key || '');
          setDetailTableCounter(newDetailTables.length);
          // 回显选择框/复选框选项
          attachOptionsToFields(id);
        } else {
          // 没有字段数据时，重置为默认状态
          const defaultSystemFields = getDefaultSystemFields();
          setFields(defaultSystemFields);
          setDetailTables([]);
          setDetailTableCounter(0);
        }

        message.success('数据加载成功');
      } catch (error: any) {
        if (error.name === 'AbortError') return;
        console.error('加载数据失败:', error);
        message.error('加载数据失败');
      } finally {
        if (!abortController.signal.aborted) {
          setLoading(false);
        }
      }
    };

    loadData(formId);

    // 清理函数：下次 effect 执行时取消上一次的请求
    return () => {
      abortController.abort();
    };
  }, [resolvedId]);

  // 创建明细表默认字段（id + 主表外键 + 租户编号）
  // 与主表 id / tenant_id 同口径：权威编码 1-1「文本字段 / 单行文本」，DB 仍为 bigint
  const createDefaultDetailFields = (mainTableName: string): Partial<FieldDefinitionFormData>[] => [
    {
      fieldName: 'id',
      fieldLabel: '主键',
      fieldHtmlType: 1,
      fieldType: 1,
      fieldDbType: 'bigint',
      fieldLength: 128,
      fieldDecimals: 0,
      isRequired: 1,
      isReadOnly: 1,
      defaultValue: '',
      sort: 0,
      status: 1,
      isSystemField: 1,
      listDisplay: 1,
    },
    {
      fieldName: 'main_id',
      fieldLabel: '主表ID',
      fieldHtmlType: 1,
      fieldType: 1,
      fieldDbType: 'bigint',
      fieldLength: 128,
      fieldDecimals: 0,
      isRequired: 1,
      isReadOnly: 0,
      defaultValue: '',
      sort: 1,
      status: 1,
      isSystemField: 1,
      listDisplay: 1,
    },
    {
      fieldName: 'tenant_id',
      fieldLabel: '租户编号',
      fieldHtmlType: 1,
      fieldType: 1,
      fieldDbType: 'bigint',
      fieldLength: 128,
      fieldDecimals: 0,
      isRequired: 1,
      isReadOnly: 0,
      defaultValue: '',
      sort: 2,
      status: 1,
      isSystemField: 1,
      listDisplay: 1,
    },
  ];

  // 新增明细表
  const handleAddDetailTable = () => {
    // 找到当前最大的明细表索引，然后+1
    // 这样删除某个明细表后，新增加表时仍然以最大索引+1为新索引
    let maxIndex = 0;
    for (const dt of detailTables) {
      const match = dt.key.match(/dt-(\d+)/);
      if (match) {
        const idx = parseInt(match[1]);
        if (idx > maxIndex) {
          maxIndex = idx;
        }
      }
    }
    const counter = maxIndex + 1;
    const mainTableName = tableConfig.tableName || 'main';
    const newTableName = `${mainTableName}_dt${counter}`;
    const newDetailTable = {
      key: `dt-${counter}`,
      config: {
        id: '',
        formName: `明细表${counter}`,
        tableName: newTableName,
        description: '',
        status: 1 as any,
      } as Partial<WorkflowBill>,
      fields: createDefaultDetailFields(mainTableName),
      selectedRowKeys: [],
    };
    setDetailTables([...detailTables, newDetailTable]);
    setActiveDetailTab(newDetailTable.key);
    // 同步更新计数器
    setDetailTableCounter(counter);
    message.success(`已添加明细表：${newTableName}`);
  };

  // 删除明细表
  // 标记为待删除，保存时才执行实际删除
  const handleRemoveDetailTable = (key: string) => {
    if (detailTables.length <= 0) {
      message.warning('请先添加明细表');
      return;
    }

    const tableToRemove = detailTables.find(dt => dt.key === key);
    if (!tableToRemove) return;

    // 从 key 中提取明细表索引（key格式为 dt-N）
    const match = key.match(/dt-(\d+)/);
    if (!match) return;
    const detailIndex = parseInt(match[1]);

    Modal.confirm({
      title: '确认删除明细表',
      content: `确定要删除明细表 "${tableToRemove.config.tableName}" 吗？点击保存后，数据库表和字段定义才会被删除。`,
      okText: '确认',
      cancelText: '取消',
      onOk: () => {
        // 记录需要删除的明细表索引
        setDetailTablesToDelete(prev => [...new Set([...prev, detailIndex])]);

        // 只更新前端状态，标记为待删除
        const newTables = detailTables.filter(dt => dt.key !== key);
        setDetailTables(newTables);
        if (activeDetailTab === key) {
          setActiveDetailTab(newTables[0]?.key || '');
        }
        message.success('明细表已标记为待删除，请点击保存后生效');
      },
    });
  };

  // 当主表名变化时，自动更新所有明细表的外键字段名
  React.useEffect(() => {
    if (tableConfig.tableName) {
      const fkFieldName = `${tableConfig.tableName}_id`;
      setDetailTables(prev => prev.map(dt => {
        if (dt.fields.length >= 2) {
          const newFields = [...dt.fields];
          if (newFields[1]) {
            newFields[1] = { ...newFields[1], fieldName: fkFieldName, fieldLabel: '主表ID' };
          }
          return { ...dt, fields: newFields };
        }
        return dt;
      }));
    }
  }, [tableConfig.tableName]);


  // 拖拽传感器（添加 distance 约束，避免点击复选框时被拖拽拦截）
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // 处理表配置变更
  const handleTableConfigChange = (field: string, value: any) => {
    setTableConfig(prev => ({ ...prev, [field]: value }));
  };

  // 选择已有主表，加载其字段和明细表
  const handleSelectExistingForm = async (formId: string) => {
    setSelectedSourceFormId(formId);
    if (!formId) {
      // 清空选择
      setFields([]);
      setDetailTables([]);
      return;
    }
    try {
      // 1. 加载表单定义
      const formData = await formApi.getById(formId);
      if (!formData) return;

      // 2. 设置基本信息（不复制ID和表名，表名用自动生成的新值）
      setTableConfig(prev => ({
        ...prev,
        formName: formData.formName || '',
        description: formData.description || '',
        status: formData.status || 1,
      }));

      // 3. 加载所有字段
      const fieldsData = await fieldApi.getByFormId(formId);
      if (!fieldsData || fieldsData.length === 0) {
        setFields([]);
        setDetailTables([]);
        return;
      }

      // 系统保留字段，不复制到新表单
      const systemFieldNames = new Set([
        'id',
        'request_id',
        'main_id',
        'is_deleted',
        'update_time',
        'update_user',
        'create_time',
        'create_user',
        'create_dept',
        'tenant_id',
      ]);

      // 分离主表字段和明细表字段
      // 兼容下划线格式（MyBatis-Plus 返回）和驼峰格式
      const mainFields: Partial<FieldDefinitionFormData>[] = [];
      const detailFieldsMap: { [key: number]: Partial<FieldDefinitionFormData>[] } = {};

      for (const f of fieldsData) {
        // 兼容多种可能的字段名格式（驼峰、下划线、全小写）
        const fieldName = f.fieldName || f.field_name || f.fieldname || '';
        // 过滤系统保留字段
        if (systemFieldNames.has(fieldName.toLowerCase())) {
          continue;
        }
        const isMain = f.isMain !== undefined ? f.isMain : (f.is_main !== undefined ? f.is_main : f.ismain);
        const detailTable = f.detailTable !== undefined ? f.detailTable : (f.detail_table !== undefined ? f.detail_table : f.detailtable);

        // 字段标签兼容：fieldLabel, field_label, fieldlabel, fieldDbName
        const fieldLabel = f.fieldLabel ?? f.field_label ?? f.fieldlabel ?? f.fieldDbName ?? f.field_db_name ?? f.fielddbname ?? '';
        // HTML类型兼容
        const fieldHtmlType = f.fieldHtmlType ?? f.field_html_type ?? f.fieldhtmltype ?? 1;
        // 字段类型兼容
        const fieldType = f.fieldType ?? f.field_type ?? f.fieldtype ?? 1;
        // 数据库字段类型兼容
        const fieldDbType = f.fieldDbType ?? f.field_db_type ?? f.fielddbtype ?? 'varchar';
        // 字段长度兼容
        const fieldLength = f.fieldLength ?? f.field_length ?? f.fieldlen ?? 255;
        // 小数位数兼容
        const fieldDecimals = f.fieldDecimals ?? f.field_decimals ?? f.decimaldigit ?? 0;
        // 是否必填兼容
        const isRequired = f.isRequired ?? f.is_required ?? f.isnull ?? 0;
        // 默认值兼容
        const defaultValue = f.defaultValue ?? f.default_value ?? f.defaultvalue ?? '';
        // 排序兼容
        const sort = f.sort ?? f.ds_order ?? f.dsOrder ?? 0;

        const fieldItem: Partial<FieldDefinitionFormData> = {
          fieldName: fieldName,
          fieldLabel: fieldLabel,
          fieldHtmlType: fieldHtmlType,
          fieldType: fieldType,
          browType: f.browType ?? f.browtype ?? f.browserType ?? null,
          fieldDbType: fieldDbType,
          fieldLength: fieldLength,
          fieldDecimals: fieldDecimals,
          isRequired: isRequired,
          isReadOnly: 0,
          defaultValue: defaultValue,
          sort: sort,
          status: 1,
          isSystemField: 0,
          listDisplay: 1,
          id: undefined, // 新建表单不保留原ID
        };
        if (isMain === 0 && detailTable) {
          const dtIdx = detailTable;
          if (!detailFieldsMap[dtIdx]) detailFieldsMap[dtIdx] = [];
          detailFieldsMap[dtIdx].push(fieldItem);
        } else {
          mainFields.push(fieldItem);
        }
      }

      // 4. 设置主表字段（保留系统默认字段）
      const defaultSystemFields = getDefaultSystemFields();
      setFields([...defaultSystemFields, ...mainFields]);

      // 5. 设置明细表
      const mainTableName = tableConfig.tableName || 'main';
      const newDetailTables: Array<{
        key: string;
        config: Partial<WorkflowBill>;
        fields: Partial<FieldDefinitionFormData>[];
        selectedRowKeys: React.Key[];
      }> = [];
      const sortedKeys = Object.keys(detailFieldsMap).sort((a, b) => Number(a) - Number(b));
      sortedKeys.forEach((key, index) => {
        const counter = index + 1;
        // 获取明细表默认系统字段（id + main_id）
        const defaultDetailFields = createDefaultDetailFields(mainTableName);
        // 合并：默认系统字段 + 从已有主表加载的用户字段
        const userDetailFields = detailFieldsMap[Number(key)] || [];
        newDetailTables.push({
          key: `dt-${counter}`,
          config: {
            id: '',
            formName: `明细表${counter}`,
            tableName: `${mainTableName}_dt${counter}`,
            description: '',
            status: 1,
          },
          fields: [...defaultDetailFields, ...userDetailFields],
          selectedRowKeys: [],
        });
      });
      setDetailTables(newDetailTables);
      setActiveDetailTab(newDetailTables[0]?.key || '');
      setDetailTableCounter(newDetailTables.length);
      // 回显选择框/复选框选项
      attachOptionsToFields(formId);

      message.success('已加载主表数据');
    } catch (error) {
      console.error('加载主表数据失败:', error);
      message.error('加载主表数据失败');
    }
  };

  // 获取下一个可用的字段序号
  const getNextFieldIndex = (currentFields: Partial<FieldDefinitionFormData>[]): number => {
    let maxIndex = 0;
    currentFields.forEach((field) => {
      const fieldName = field.fieldName || '';
      const match = fieldName.match(/^field_(\d+)$/);
      if (match) {
        const index = parseInt(match[1], 10);
        if (index > maxIndex) {
          maxIndex = index;
        }
      }
    });
    return maxIndex + 1;
  };

  // 添加字段
  const handleAddField = () => {
    const nextIndex = getNextFieldIndex(fields);
    const newField: Partial<FieldDefinitionFormData> = {
      fieldName: `field_${nextIndex}`,
      fieldLabel: `字段${nextIndex}`,
      fieldHtmlType: 1,
      fieldType: 1,
      fieldDbType: 'varchar',
      fieldLength: 255,
      isRequired: 0,
      isReadOnly: 0,
      sort: fields.length,
      status: 1,
    };
    setFields([...fields, newField]);
  };

  // 批量删除字段
  const handleBatchDelete = () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先勾选要删除的字段');
      return;
    }
    // 解析选中的行索引
    const selectedIndices = selectedRowKeys
      .map((key) => {
        const match = key.toString().match(/field-(\d+)/);
        return match ? parseInt(match[1]) : -1;
      })
      .filter((idx) => idx >= 0);

    // 校验：禁止删除系统默认字段
    const hasSystemField = selectedIndices.some((idx) => fields[idx]?.isSystemField === 1);
    if (hasSystemField) {
      message.error('系统默认字段禁止删除');
      return;
    }

    Modal.confirm({
      title: '确认批量删除',
      content: `确定要删除选中的 ${selectedIndices.length} 个字段吗？`,
      okText: '确认',
      cancelText: '取消',
      onOk: () => {
        const newFields = fields.filter((_, idx) => !selectedIndices.includes(idx));
        setFields(newFields);
        setSelectedRowKeys([]);
        message.success('字段已删除');
      },
    });
  };

  // 明细表 - 新增字段
  const handleAddDetailField = () => {
    const currentTable = detailTables.find(dt => dt.key === activeDetailTab);
    if (!currentTable) return;
    const nextIndex = getNextFieldIndex(currentTable.fields);
    const newField: Partial<FieldDefinitionFormData> = {
      fieldName: `field_${nextIndex}`,
      fieldLabel: `字段${nextIndex}`,
      fieldHtmlType: 1,
      fieldType: 1,
      fieldDbType: 'varchar',
      fieldLength: 255,
      isRequired: 0,
      isReadOnly: 0,
      sort: currentTable.fields.length,
      status: 1,
      isSystemField: 0,
      listDisplay: 1,
    };
    setDetailTables(prev => prev.map(dt =>
      dt.key === activeDetailTab
        ? { ...dt, fields: [...dt.fields, newField] }
        : dt
    ));
  };

  // 明细表 - 删除单个字段
  const handleDeleteDetailField = (index: number) => {
    // 捕获要删除的字段
    const currentTable = detailTables.find(dt => dt.key === activeDetailTab);
    const deletedField = currentTable?.fields[index];

    Modal.confirm({
      title: '确认删除',
      content: `确定要删除字段 "${deletedField?.fieldLabel}" 吗？`,
      okText: '确认',
      cancelText: '取消',
      onOk: async () => {
        // 先从前端状态中移除
        setDetailTables(prev => prev.map(dt => {
          if (dt.key !== activeDetailTab) return dt;
          const newFields = [...dt.fields];
          newFields.splice(index, 1);
          return { ...dt, fields: newFields };
        }));

        // 如果字段已保存到数据库（有 ID），立即调用后端删除
        if (deletedField?.id) {
          try {
            await fieldApi.delete(deletedField.id.toString());
            message.success('字段已删除');
          } catch (error) {
            message.error('删除字段失败');
            console.error('删除字段失败:', error);
          }
        } else {
          message.success('字段已删除');
        }
      },
    });
  };

  // 明细表 - 更新字段（使用 useCallback 缓存）
  const handleDetailFieldChange = useCallback((index: number, field: string, value: any) => {
    setDetailTables(prev => {
      // 找到当前明细表
      const currentTable = prev.find(dt => dt.key === activeDetailTab);
      if (!currentTable) return prev;

      // 如果修改的是字段编码，先校验是否重复
      if (field === 'fieldName' && value) {
        const isDuplicate = currentTable.fields.some((f, i) =>
          i !== index && f.fieldName === value
        );
        if (isDuplicate) {
          message.error(`字段编码 "${value}" 已存在，请使用其他编码`);
          return prev;
        }
      }

      return prev.map(dt => {
        if (dt.key !== activeDetailTab) return dt;

        const newFields = [...dt.fields];
        (newFields[index] as any)[field] = value;
        if (field === 'fieldHtmlType' || field === 'fieldType') {
          const htmlType = field === 'fieldHtmlType' ? value : newFields[index].fieldHtmlType;
          const type = field === 'fieldType' ? value : newFields[index].fieldType;
          (newFields[index] as any).fieldDbType = getDbTypeByFieldType(htmlType, type);
        }
        return { ...dt, fields: newFields };
      });
    });
  }, [activeDetailTab]);

  // 删除单个字段
  const handleDeleteField = (field: Partial<FieldDefinitionFormData>) => {
    Modal.confirm({
      title: '确认删除',
      content: `确定要删除字段 "${field?.fieldLabel}" 吗？`,
      okText: '确认',
      cancelText: '取消',
      onOk: async () => {
        // 先从前端状态中移除
        // 使用字段编码作为唯一标识符进行匹配（更可靠）
        setFields(prevFields => {
          const targetFieldName = field?.fieldName;
          const targetId = field?.id;

          return prevFields.filter(f => {
            // 如果有 ID，优先使用 ID 匹配
            if (targetId && f.id) {
              return f.id !== targetId;
            }
            // 否则使用字段编码匹配
            if (targetFieldName && f.fieldName) {
              return f.fieldName !== targetFieldName;
            }
            // 最后使用引用匹配
            return f !== field;
          });
        });

        // 如果字段已保存到数据库（有 ID），立即调用后端删除
        if (field?.id) {
          try {
            console.log('正在删除字段，ID:', field.id);
            const response = await fieldApi.delete(field.id.toString());
            console.log('删除字段响应:', response);
            message.success('字段已删除');
          } catch (error) {
            console.error('删除字段失败 - 详细错误:', error);
            message.error('删除字段失败：' + (error as any)?.message || '未知错误');
          }
        } else {
          console.log('字段无 ID，仅从前端移除');
          message.success('字段已删除');
        }
      },
    });
  };

  // 更新字段（使用 useCallback 缓存，避免每次渲染都创建新的函数实例）
  const handleFieldChange = useCallback((index: number, field: string, value: any) => {
    setFields(prevFields => {
      const newFields = [...prevFields];

      // 如果修改的是字段编码，先校验是否重复
      if (field === 'fieldName' && value) {
        const isDuplicate = prevFields.some((f, i) =>
          i !== index && f.fieldName === value
        );
        if (isDuplicate) {
          message.error(`字段编码 "${value}" 已存在，请使用其他编码`);
          return prevFields;
        }
      }

      (newFields[index] as any)[field] = value;

      if (field === 'fieldHtmlType' || field === 'fieldType') {
        const htmlType = field === 'fieldHtmlType' ? value : newFields[index].fieldHtmlType;
        const type = field === 'fieldType' ? value : newFields[index].fieldType;
        (newFields[index] as any).fieldDbType = getDbTypeByFieldType(htmlType, type);
      }

      return newFields;
    });
  }, []);

  // 拖拽结束
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setFields((items) => {
        const oldIndex = items.findIndex((_, idx) => `field-${idx}` === active.id);
        const newIndex = items.findIndex((_, idx) => `field-${idx}` === over.id);
        if (oldIndex === -1 || newIndex === -1) return items;
        const newFields = [...items];
        const [moved] = newFields.splice(oldIndex, 1);
        newFields.splice(newIndex, 0, moved);
        return newFields.map((f, i) => ({ ...f, sort: i }));
      });
    }
  };

  // 明细表拖拽结束
  const handleDetailDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setDetailTables(prev => prev.map(dt => {
        if (dt.key !== activeDetailTab) return dt;
        const items = [...dt.fields];
        const oldIndex = items.findIndex((_, idx) => `detail-field-${idx}` === active.id);
        const newIndex = items.findIndex((_, idx) => `detail-field-${idx}` === over.id);
        if (oldIndex === -1 || newIndex === -1) return dt;
        const [moved] = items.splice(oldIndex, 1);
        items.splice(newIndex, 0, moved);
        return { ...dt, fields: items.map((f, i) => ({ ...f, sort: i })) };
      }));
    }
  };

  // 编码归一：后端可能返回 number / 数字字符串，查表前统一转 number
  const toTypeNum = (value: unknown): number => {
    const n = Number(value ?? 0);
    return Number.isFinite(n) ? n : 0;
  };

  // 公共字典生成的选项带「1-xxx」前缀，表格里只显示文案
  const stripOptionPrefix = (label: string): string => label.replace(/^\d+\s*-\s*/, '');

  // 字段类型文案：直接复用公共模块，消除本地副本
  const getFieldTypeLabel = (htmlType?: number | string, type?: number | string): string =>
    getSharedFieldTypeLabel(toTypeNum(htmlType), toTypeNum(type));

  // 当前生效的细分类型：浏览按钮以 browType 为最高优先级
  const getEffectiveFieldType = (record: any): number => {
    const htmlType = toTypeNum(record?.fieldHtmlType);
    if (htmlType === 3) {
      const browserType = resolveBrowserType(record);
      if (browserType && browserType > 0) return browserType;
    }
    return toTypeNum(record?.fieldType) || getFieldTypeOptions(htmlType)[0]?.value || 1;
  };

  const getDefaultFieldType = (htmlType: unknown): number =>
    getFieldTypeOptions(toTypeNum(htmlType))[0]?.value || 1;

  // 切换字段类型：合法时保留已选细分类型，非法时才回退默认值
  const applyFieldHtmlTypeChange = (
    index: number,
    record: any,
    change: (index: number, field: string, value: any) => void,
    value: unknown,
  ) => {
    const nextHtmlType = toTypeNum(value);
    const currentType = getEffectiveFieldType(record);
    const allowed = getFieldTypeOptions(nextHtmlType).map((o) => o.value);
    const nextType = allowed.includes(currentType) ? currentType : getDefaultFieldType(nextHtmlType);

    change(index, 'fieldHtmlType', nextHtmlType);
    change(index, 'fieldType', nextType);
    // browType 只在浏览按钮大类下有意义；离开该大类时清理，避免运行时误判
    change(index, 'browType', nextHtmlType === 3 ? nextType : null);
    change(index, 'fieldDbType', getDbTypeByFieldType(nextHtmlType, nextType));
  };

  // 数据库类型推导统一走公共模块，避免与后端和其它页面漂移
  const getDbTypeByFieldType = (htmlType: number, type: number): string =>
    getSharedDbTypeByFieldType(htmlType, type);

  // ===== 外键 / 索引配置辅助 =====
  const scopeOptions = [
    { label: '主表', value: 0 },
    ...detailTables.map((dt) => {
      const match = dt.key.match(/dt-(\d+)/);
      const idx = match ? Number(match[1]) : 0;
      return { label: dt.config.tableName || `明细表${idx}`, value: idx };
    }),
  ];

  const fieldsForScope = (scope: number): Partial<FieldDefinitionFormData>[] => {
    if (scope === 0) return fields;
    const dt = detailTables.find((item) => {
      const match = item.key.match(/dt-(\d+)/);
      return match && Number(match[1]) === scope;
    });
    return dt?.fields || [];
  };

  const foreignKeyTableOptions = (existingForms || [])
    .filter((form) => String(form.id) !== String(resolvedId) && !!form.tableName)
    .map((form) => ({
      label: `${form.tableName}${form.formName ? `（${form.formName}）` : ''}`,
      value: form.tableName as string,
    }));

  const upsertForeignKey = (scope: number, fieldCode: string, patch: Partial<FormForeignKey>) => {
    setForeignKeys((prev) => {
      const found = prev.find((item) => Number(item.detailTable || 0) === scope && item.fieldCode === fieldCode);
      const rest = prev.filter((item) => !(Number(item.detailTable || 0) === scope && item.fieldCode === fieldCode));
      const next: FormForeignKey = {
        ...(found || {}),
        detailTable: scope,
        fieldCode,
        mainTable: patch.mainTable ?? found?.mainTable ?? '',
        mainField: patch.mainField ?? found?.mainField ?? 'id',
      };
      if (!next.mainTable || !next.mainField) return rest;
      return [...rest, next];
    });
  };

  const updateIndexAt = (index: number, patch: Partial<FormIndex>) => {
    setIndexes((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  // 字段类型列（主表/明细表共用同一份配置，避免两侧漂移）
  const buildFieldHtmlTypeColumn = (
    change: (index: number, field: string, value: any) => void,
    isDetail: boolean,
  ) => ({
    title: '字段类型',
    dataIndex: 'fieldHtmlType',
    key: 'fieldHtmlType',
    width: 120,
    render: (value: any, record: any, index: number) => (
      <Select
        value={toTypeNum(value)}
        size="small"
        onChange={(val) => applyFieldHtmlTypeChange(index, record, change, val)}
        style={{ width: '100%' }}
        bordered={false}
        disabled={record.isSystemField === 1
          || (isDetail ? isDetailFieldLocked(record) : isFieldLocked(record))}
      >
        {getFieldHtmlTypeOptions().map((o) => (
          <Select.Option key={o.value} value={o.value}>{stripOptionPrefix(o.label)}</Select.Option>
        ))}
      </Select>
    ),
  });

  // 类型列（主表/明细表共用；浏览按钮沿用预览/弹窗样式）
  const buildFieldTypeColumn = (
    change: (index: number, field: string, value: any) => void,
    isDetail: boolean,
  ) => ({
    title: '类型',
    dataIndex: 'fieldType',
    key: 'fieldType',
    width: 130,
    render: (_value: any, record: any, index: number) => {
      const htmlType = toTypeNum(record?.fieldHtmlType);
      const effectiveType = getEffectiveFieldType(record);
      const options = getFieldTypeOptions(htmlType).map((o) => (
        <Select.Option key={o.value} value={o.value}>{stripOptionPrefix(o.label)}</Select.Option>
      ));

      const handleTypeChange = (val: unknown) => {
        const nextType = toTypeNum(val);
        change(index, 'fieldType', nextType);
        if (htmlType === 3) change(index, 'browType', nextType);
        change(index, 'fieldDbType', getDbTypeByFieldType(htmlType, nextType));
      };

      if (htmlType === 3) {
        const currentLabel = getBrowserTypeLabel(effectiveType) || '未知类型';
        const systemLocked = record.isSystemField === 1;
        // 预览与修改分离：有数据或系统字段时禁止改类型，但预览始终可用
        const typeLocked = systemLocked || (isDetail ? isDetailFieldLocked(record) : isFieldLocked(record));
        return (
          <div style={{ display: 'inline-block', width: '100%', position: 'relative' }}>
            <div
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                setBrowserPreviewField({ label: currentLabel, type: effectiveType || 1 });
                setBrowserPreviewVisible(true);
              }}
              style={{
                position: 'absolute', top: 0, left: 0, width: 'calc(100% - 28px)', height: '100%',
                zIndex: 2, cursor: 'pointer', display: 'flex', alignItems: 'center',
                color: '#1890ff', textDecoration: 'underline',
                paddingLeft: 8, fontSize: 13,
              }}
              title="点击预览"
            >
              {currentLabel}
            </div>
            <Select
              value={effectiveType}
              size="small"
              onChange={handleTypeChange}
              style={{ width: '100%', opacity: 0 }}
              bordered={false}
              disabled={typeLocked}
              suffixIcon={null}
            >
              {options}
            </Select>
            <div
              onClick={(e) => {
                if (typeLocked) return;
                e.stopPropagation();
                e.preventDefault();
                setPickerContext({
                  index,
                  isDetail,
                  currentType: effectiveType || 1,
                  fieldLabel: record.fieldLabel || currentLabel,
                  record,
                });
                setTypePickerVisible(true);
              }}
              style={{
                position: 'absolute', top: 0, right: 0, width: 28, height: '100%',
                zIndex: 2, cursor: typeLocked ? 'default' : 'pointer', display: 'flex', alignItems: 'center',
                justifyContent: 'center', color: typeLocked ? '#ccc' : '#999', background: '#fff',
              }}
              title={typeLocked ? '字段已有数据或系统字段，不可修改' : '点击选择浏览按钮类型'}
            >
              <DownOutlined />
            </div>
          </div>
        );
      }
      return (
        <Select
          value={effectiveType}
          size="small"
          onChange={handleTypeChange}
          style={{ width: '100%' }}
          bordered={false}
          disabled={record.isSystemField === 1
            || (isDetail ? isDetailFieldLocked(record) : isFieldLocked(record))
            || !htmlType}
        >
          {options}
        </Select>
      );
    },
  });

  // 表格列定义（用 useMemo 缓存，避免每次渲染重新创建导致输入框失焦）
  const columns = useMemo(() => [
    {
      title: '序号',
      dataIndex: 'sort',
      key: 'sort',
      width: 70,
      render: (_: any, __: any, index: number) => <DragHandle index={index} />,
    },
    {
      title: '字段编码',
      dataIndex: 'fieldName',
      key: 'fieldName',
      width: 150,
      render: (value: string | undefined, record: any, index: number) => (
        <EditableCell
          value={value}
          record={record}
          index={index}
          field="fieldName"
          disabled={isFieldLocked(record)}
          onChange={handleFieldChange}
        />
      ),
    },
    {
      title: '字段名称',
      dataIndex: 'fieldLabel',
      key: 'fieldLabel',
      width: 150,
      render: (value: string | undefined, record: any, index: number) => (
        <EditableCell
          value={value}
          record={record}
          index={index}
          field="fieldLabel"
          disabled={isFieldLocked(record)}
          onChange={handleFieldChange}
        />
      ),
    },
    buildFieldHtmlTypeColumn(handleFieldChange, false),
    buildFieldTypeColumn(handleFieldChange, false),
    {
      title: '数据库类型',
      dataIndex: 'fieldDbType',
      key: 'fieldDbType',
      width: 110,
      // 既有规范标准：数据库类型根据字段类型自动确定，只读显示
      render: (value: string | undefined) => (
        <span style={{ padding: '0 8px' }}>{value || '-'}</span>
      ),
    },
    {
      title: '默认值',
      dataIndex: 'defaultValue',
      key: 'defaultValue',
      width: 120,
      render: (value: string | undefined, record: any, index: number) => (
        <Input
          value={value}
          size="small"
          onChange={(e) => handleFieldChange(index, 'defaultValue', e.target.value)}
          placeholder="默认值"
          bordered={false}
          style={{ padding: 0 }}
          disabled={record.isSystemField === 1 || isFieldLocked(record)}
        />
      ),
    },
    {
      title: '文本长度',
      dataIndex: 'fieldLength',
      key: 'fieldLength',
      width: 90,
      // 既有规范标准：仅文本字段（htmlType=1）可设置文本长度
      render: (value: number | undefined, record: any, index: number) => (
        <InputNumber
          value={value}
          size="small"
          onChange={(val) => handleFieldChange(index, 'fieldLength', val)}
          min={0}
          max={4000}
          bordered={false}
          style={{ width: '100%', padding: 0 }}
          disabled={record.isSystemField === 1 || isFieldLocked(record) || record.fieldHtmlType !== 1}
          placeholder={record.fieldHtmlType === 1 ? '长度' : '仅文本字段'}
        />
      ),
    },
    {
      title: '小数位数',
      dataIndex: 'fieldDecimals',
      key: 'fieldDecimals',
      width: 90,
      // 既有规范标准：仅浮点数（htmlType=1, type=5）可设置小数位数
      render: (value: number | undefined, record: any, index: number) => (
        <InputNumber
          value={value}
          size="small"
          onChange={(val) => handleFieldChange(index, 'fieldDecimals', val)}
          min={0}
          max={10}
          bordered={false}
          style={{ width: '100%', padding: 0 }}
          disabled={record.isSystemField === 1 || isFieldLocked(record) || !(record.fieldHtmlType === 1 && record.fieldType === 5)}
          placeholder={(record.fieldHtmlType === 1 && record.fieldType === 5) ? '小数位' : '仅浮点数'}
        />
      ),
    },
    {
      title: '选项',
      key: 'options',
      width: 90,
      render: (_: any, record: any, index: number) => {
        const isSelect = record.fieldHtmlType === 4 || record.fieldHtmlType === 6;
        if (!isSelect) return <span style={{ color: '#bbb' }}>—</span>;
        const optCount = (record.options && record.options.length) || 0;
        return (
          <Button type="link" size="small" disabled={isFieldLocked(record)} onClick={() => openOptionModal(index, false)}>
            选项{optCount > 0 ? `(${optCount})` : ''}
          </Button>
        );
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_: any, record: any, index: number) => (
        record.isSystemField === 1 ? null : (
          <Space size={0}>
            <Tooltip title="删除">
              <Button
                type="text"
                danger
                size="small"
                icon={<DeleteOutlined />}
                disabled={isFieldLocked(record)}
                onClick={() => handleDeleteField(record)}
              />
            </Tooltip>
          </Space>
        )
      ),
    },
  ], [handleFieldChange, isFieldLocked, isDetailFieldLocked]);

  // 表格行选择配置
  const rowSelection = {
    selectedRowKeys,
    onChange: (newSelectedKeys: React.Key[]) => {
      setSelectedRowKeys(newSelectedKeys);
    },
    getCheckboxProps: (record: any) => ({
      disabled: record.isSystemField === 1 || isFieldLocked(record),
      style: record.isSystemField === 1 || isFieldLocked(record) ? { cursor: 'not-allowed' } : {},
    }),
  };

  // 明细表列定义（用 useMemo 缓存）
  const detailColumns = useMemo(() => [
    {
      title: '序号',
      dataIndex: 'sort',
      key: 'sort',
      width: 70,
      render: (_: any, __: any, index: number) => <DragHandle index={index} />,
    },
    {
      title: '字段编码',
      dataIndex: 'fieldName',
      key: 'fieldName',
      width: 150,
      render: (value: string | undefined, record: any, index: number) => (
        <EditableCell
          value={value}
          record={record}
          index={index}
          field="fieldName"
          disabled={isDetailFieldLocked(record)}
          onChange={(index, field, value) => handleDetailFieldChange(index, field, value)}
        />
      ),
    },
    {
      title: '字段名称',
      dataIndex: 'fieldLabel',
      key: 'fieldLabel',
      width: 150,
      render: (value: string | undefined, record: any, index: number) => (
        <EditableCell
          value={value}
          record={record}
          index={index}
          field="fieldLabel"
          disabled={isDetailFieldLocked(record)}
          onChange={(index, field, value) => handleDetailFieldChange(index, field, value)}
        />
      ),
    },
    buildFieldHtmlTypeColumn(handleDetailFieldChange, true),
    buildFieldTypeColumn(handleDetailFieldChange, true),
    {
      title: '数据库类型',
      dataIndex: 'fieldDbType',
      key: 'fieldDbType',
      width: 110,
      // 既有规范标准：数据库类型根据字段类型自动确定，只读显示
      render: (value: string | undefined) => (
        <span style={{ padding: '0 8px' }}>{value || '-'}</span>
      ),
    },
    {
      title: '默认值',
      dataIndex: 'defaultValue',
      key: 'defaultValue',
      width: 120,
      render: (value: string | undefined, record: any, index: number) => (
        <Input
          value={value}
          size="small"
          onChange={(e) => handleDetailFieldChange(index, 'defaultValue', e.target.value)}
          placeholder="默认值"
          bordered={false}
          style={{ padding: 0 }}
          disabled={record.isSystemField === 1 || isDetailFieldLocked(record)}
        />
      ),
    },
    {
      title: '文本长度',
      dataIndex: 'fieldLength',
      key: 'fieldLength',
      width: 90,
      // 既有规范标准：仅文本字段（htmlType=1）可设置文本长度
      render: (value: number | undefined, record: any, index: number) => (
        <InputNumber
          value={value}
          size="small"
          onChange={(val) => handleDetailFieldChange(index, 'fieldLength', val)}
          min={0}
          max={4000}
          bordered={false}
          style={{ width: '100%', padding: 0 }}
          disabled={record.isSystemField === 1 || isDetailFieldLocked(record) || record.fieldHtmlType !== 1}
          placeholder={record.fieldHtmlType === 1 ? '长度' : '仅文本字段'}
        />
      ),
    },
    {
      title: '小数位数',
      dataIndex: 'fieldDecimals',
      key: 'fieldDecimals',
      width: 90,
      // 既有规范标准：仅浮点数（htmlType=1, type=5）可设置小数位数
      render: (value: number | undefined, record: any, index: number) => (
        <InputNumber
          value={value}
          size="small"
          onChange={(val) => handleDetailFieldChange(index, 'fieldDecimals', val)}
          min={0}
          max={10}
          bordered={false}
          style={{ width: '100%', padding: 0 }}
          disabled={record.isSystemField === 1 || isDetailFieldLocked(record) || !(record.fieldHtmlType === 1 && record.fieldType === 5)}
          placeholder={(record.fieldHtmlType === 1 && record.fieldType === 5) ? '小数位' : '仅浮点数'}
        />
      ),
    },
    {
      title: '选项',
      key: 'options',
      width: 90,
      render: (_: any, record: any, index: number) => {
        const isSelect = record.fieldHtmlType === 4 || record.fieldHtmlType === 6;
        if (!isSelect) return <span style={{ color: '#bbb' }}>—</span>;
        const optCount = (record.options && record.options.length) || 0;
        return (
          <Button type="link" size="small" disabled={isDetailFieldLocked(record)} onClick={() => openOptionModal(index, true)}>
            选项{optCount > 0 ? `(${optCount})` : ''}
          </Button>
        );
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_: any, record: any, index: number) => (
        record.isSystemField === 1 ? null : (
          <Space size={0}>
            <Tooltip title="删除">
              <Button
                type="text"
                danger
                size="small"
                icon={<DeleteOutlined />}
                disabled={isDetailFieldLocked(record)}
                onClick={() => handleDeleteDetailField(index)}
              />
            </Tooltip>
          </Space>
        )
      ),
    },
  ], [handleDetailFieldChange, isFieldLocked, isDetailFieldLocked]);

  // 获取当前激活明细表的行选择配置
  const getDetailRowSelection = () => {
    const currentTable = detailTables.find(dt => dt.key === activeDetailTab);
    if (!currentTable) return undefined;
    return {
      selectedRowKeys: currentTable.selectedRowKeys,
      onChange: (newSelectedKeys: React.Key[]) => {
        setDetailTables(prev => prev.map(dt =>
          dt.key === activeDetailTab ? { ...dt, selectedRowKeys: newSelectedKeys } : dt
        ));
      },
      getCheckboxProps: (record: any) => ({
        disabled: record.isSystemField === 1 || isDetailFieldLocked(record),
        style: record.isSystemField === 1 || isDetailFieldLocked(record) ? { cursor: 'not-allowed' } : {},
      }),
    };
  };

  // 明细表批量删除
  const handleBatchDeleteDetail = () => {
    const currentTable = detailTables.find(dt => dt.key === activeDetailTab);
    if (!currentTable) return;
    if (currentTable.selectedRowKeys.length === 0) {
      message.warning('请先勾选要删除的字段');
      return;
    }
    const selectedIndices = currentTable.selectedRowKeys
      .map((key) => {
        const match = key.toString().match(/detail-field-(\d+)/);
        return match ? parseInt(match[1]) : -1;
      })
      .filter((idx) => idx >= 0);

    const hasSystemField = selectedIndices.some((idx) => currentTable.fields[idx]?.isSystemField === 1);
    if (hasSystemField) {
      message.error('系统默认字段禁止删除');
      return;
    }

    Modal.confirm({
      title: '确认批量删除',
      content: `确定要删除选中的 ${selectedIndices.length} 个字段吗？`,
      okText: '确认',
      cancelText: '取消',
      onOk: () => {
        const newFields = currentTable.fields.filter((_, idx) => !selectedIndices.includes(idx));
        setDetailTables(prev => prev.map(dt =>
          dt.key === activeDetailTab
            ? { ...dt, fields: newFields, selectedRowKeys: [] }
            : dt
        ));
        message.success('字段已删除');
      },
    });
  };

  // 生成 SQL
  const generatePreviewSql = () => {
    if (!tableConfig.tableName) {
      message.warning('请先填写表名');
      return;
    }
    let sql = `CREATE TABLE IF NOT EXISTS \`${tableConfig.tableName}\` (\n`;
    sql += `  \`id\` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',\n`;
    fields.forEach((field) => {
      const dbType = field.fieldDbType || 'varchar';
      const length = field.fieldLength || 255;
      const nullable = field.isRequired === 1 ? 'NOT NULL' : 'DEFAULT NULL';
      const defaultVal = field.defaultValue ? ` DEFAULT '${field.defaultValue}'` : '';
      const comment = field.fieldLabel ? ` COMMENT '${field.fieldLabel}'` : '';
      sql += `  \`${field.fieldName}\` ${dbType}(${length}) ${nullable}${defaultVal}${comment},\n`;
    });
    sql += `  PRIMARY KEY (\`id\`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='${tableConfig.formName || ''}';\n`;
    setPreviewSql(sql);
  };

  // 生成 JSON
  const generatePreviewFormJson = () => {
    const formJson = {
      formName: tableConfig.formName,
      tableName: tableConfig.tableName,
      description: tableConfig.description,
      fields: fields.map(f => ({
        name: f.fieldName,
        label: f.fieldLabel,
        type: getFieldTypeLabel(f.fieldHtmlType, getEffectiveFieldType(f)),
        dbType: f.fieldDbType,
        length: f.fieldLength,
        required: f.isRequired === 1,
        readOnly: f.isReadOnly === 1,
        defaultValue: f.defaultValue,
        sort: f.sort,
      })),
    };
    setPreviewFormJson(JSON.stringify(formJson, null, 2));
  };

  // 保存
  const handleSave = async () => {
    // 表名自动生成（异步竞态时现场补取）；表单名称必须填写
    let tableName = tableConfig.tableName;
    if (!tableName) {
      try {
        tableName = await formApi.getNextTableName(tableSource || undefined);
      } catch { /* 下面校验仍会兜住 */ }
    }
    const formName = tableConfig.formName;
    if (!formName) {
      message.error('请填写表单名称');
      return;
    }
    if (!tableName) {
      message.error('表名生成失败，请稍后重试');
      return;
    }
    if (fields.length === 0) {
      message.error('请至少添加一个字段');
      return;
    }

    // 定义系统默认字段
    const systemFieldNames = new Set(['id', 'request_id', 'main_id', 'is_deleted', 'update_time', 'update_user', 'create_time', 'create_user', 'create_dept', 'tenant_id', 'modedatacreator', 'modedatacreatedate', 'modedatacreatetime', 'modedatamodifier', 'modedatamodifydate', 'modedatamodifytime', 'mode_uuid']);

    // 校验主表是否只有默认字段
    const mainNonSystemFields = fields.filter(f => !systemFieldNames.has((f.fieldName || '').toLowerCase()));
    if (mainNonSystemFields.length === 0) {
      message.error('主表只有默认字段，请至少添加一个自定义字段');
      return;
    }

    // 校验每个明细表是否只有默认字段
    for (let i = 0; i < detailTables.length; i++) {
      const detailTable = detailTables[i];
      const detailNonSystemFields = detailTable.fields.filter(f => !systemFieldNames.has((f.fieldName || '').toLowerCase()));
      if (detailNonSystemFields.length === 0) {
        message.error(`明细表 ${i + 1} 只有默认字段，请至少添加一个自定义字段`);
        return;
      }
    }
    setSaving(true);
    try {
      // 1. 保存表单定义
      let formId = tableConfig.id;
      const detailCount = detailTables.length;
      if (!formId) {
        const result = await formApi.create({
          formName,
          tableName,
          description: tableConfig.description,
          status: tableConfig.status,
          detailTableCount: detailCount,
        } as any, true);
        formId = result.id;
        setTableConfig(prev => ({ ...prev, id: formId }));
        if (selectedDirId) {
          await moveFormToDir(formId, selectedDirId);
        }
        message.success('表单创建成功');
      } else {
        await formApi.update(formId, {
          formName,
          tableName,
          description: tableConfig.description,
          status: tableConfig.status,
          detailTableCount: detailCount,
        } as any, true);
        message.success('表单更新成功');
      }

      // 2. 保存主表字段
      console.log('[TableDesign] 开始保存主表字段，当前字段数:', fields.length);

      // 0. 先处理待删除的明细表（保存时才执行实际删除）
      if (detailTablesToDelete.length > 0 && formId) {
        console.log('[TableDesign] 开始删除待删除的明细表:', detailTablesToDelete);
        for (const detailIndex of detailTablesToDelete) {
          try {
            const result = await formApi.deleteDetailTable(formId, detailIndex);
            if (!result.success) {
              console.error('[TableDesign] 删除明细表失败:', detailIndex, result.msg);
              message.warning(`删除明细表 ${detailIndex} 失败: ${result.msg}`);
            } else {
              console.log('[TableDesign] 已删除明细表:', detailIndex);
            }
          } catch (error: any) {
            console.error('[TableDesign] 删除明细表异常:', detailIndex, error);
            message.error(`删除明细表 ${detailIndex} 异常: ${error?.message || error}`);
          }
        }
        // 清空待删除列表
        setDetailTablesToDelete([]);
      }

      let savedMainCount = 0;
      for (const field of fields) {
        // 保留字段原有的 isMain 值，未设置时默认为主表字段(1)
        const fieldData = {
          ...field,
          formId,
          isMain: field.isMain !== undefined ? field.isMain : 1
        } as FieldDefinitionFormData;
        console.log('[TableDesign] 保存主表字段:', field.fieldName, '| id:', field.id || '新增', '| isMain:', fieldData.isMain);
        try {
          if (field.id) {
            await fieldApi.update(field.id, fieldData, true);
          } else {
            const created = await fieldApi.create(fieldData, true);
            if (created && created.id) field.id = created.id; // 捕获新ID，供选项保存使用
          }
          savedMainCount++;
        } catch (error: any) {
          console.error('[TableDesign] 保存主表字段失败:', field.fieldName, error);
          message.error(`保存字段 ${field.fieldName} 失败: ${error?.message || error}`);
        }
      }
      console.log('[TableDesign] 主表字段保存完成，成功:', savedMainCount, '/', fields.length);

      // 3. 保存明细表字段
      let savedDetailCount = 0;
      for (let dtIndex = 0; dtIndex < detailTables.length; dtIndex++) {
        const detailTable = detailTables[dtIndex];
        // 从明细表的 key 中提取实际的索引（如 dt-3 提取 3）；非法/超大值回退到顺序索引，
        // 避免历史 key 里的毫秒时间戳被当成明细表序号提交导致后端 int 溢出。
        const match = detailTable.key.match(/^dt-(\d+)$/);
        const parsed = match ? parseInt(match[1], 10) : NaN;
        const detailIndex = Number.isInteger(parsed) && parsed > 0 && parsed <= detailTables.length
          ? parsed
          : dtIndex + 1;
        for (const field of detailTable.fields) {
          const fieldData = {
            ...field,
            formId,
            detailTable: detailIndex,
            isMain: 0, // 明细表字段
          } as FieldDefinitionFormData;
          console.log('[TableDesign] 保存明细表字段:', field.fieldName, '| id:', field.id || '新增', '| detailTable:', detailIndex, '| key:', detailTable.key);
          try {
            if (field.id) {
              // 更新字段时，保留原有的 detailTable 值，避免因为前端索引变化导致更新错误
              const originalDetailTable = field.detailTable;
              if (originalDetailTable !== undefined && originalDetailTable !== null && originalDetailTable !== 0) {
                fieldData.detailTable = originalDetailTable;
              }
              await fieldApi.update(field.id, fieldData, true);
            } else {
              const created = await fieldApi.create(fieldData, true);
              if (created && created.id) field.id = created.id; // 捕获新ID，供选项保存使用
            }
            savedDetailCount++;
          } catch (error: any) {
            console.error('[TableDesign] 保存明细表字段失败:', field.fieldName, error);
            message.error(`保存明细表字段 ${field.fieldName} 失败: ${error?.message || error}`);
          }
        }
      }
      // 5. 同步选择框/复选框选项（后端按 fieldId 先删后插）
      try {
        const allSelFields: Partial<FieldDefinitionFormData>[] = [
          ...fields,
          ...detailTables.flatMap(dt => dt.fields),
        ].filter(f => (f.fieldHtmlType === 4 || f.fieldHtmlType === 6) && f.id);
        for (const f of allSelFields) {
          await fieldOptionApi.saveOptions(String(f.id), formId, f.options || []);
        }
        console.log('[TableDesign] 选项保存完成，字段数:', allSelFields.length);
      } catch (e) {
        console.error('[TableDesign] 选项保存失败:', e);
        message.warning('部分字段选项保存失败');
      }

      console.log('[TableDesign] 明细表字段保存完成，成功:', savedDetailCount);
      if (savedMainCount > 0 || savedDetailCount > 0) {
        message.success('表单定义保存成功');
      } else {
        message.warning('没有字段需要保存');
      }

      // 4. 自动同步数据库表结构（使用前端传入的字段定义）
      try {
        if (!formId) {
          message.error('表单ID不存在');
        } else {
          // 将主表字段和明细表字段合并，传递给后端
          const systemFieldNames = new Set(['id', 'request_id', 'main_id', 'is_deleted', 'update_time', 'update_user', 'create_time', 'create_user', 'create_dept', 'tenant_id']);
          const allFieldsToSync = [...fields]
            .filter(f => !systemFieldNames.has((f.fieldName || '').toLowerCase()))
            .map(f => ({
              id: f.id,
              fieldName: f.fieldName,
              fieldLabel: f.fieldLabel,
              fieldDbName: f.fieldDbName,
              fieldHtmlType: f.fieldHtmlType,
              fieldType: f.fieldType,
              browType: f.browType,
              fieldDbType: f.fieldDbType,
              fieldLength: f.fieldLength,
              fieldDecimals: f.fieldDecimals,
              isRequired: f.isRequired,
              isReadOnly: f.isReadOnly,
              defaultValue: f.defaultValue,
              sort: f.sort,
              status: f.status,
              isSystemField: f.isSystemField,
              listDisplay: f.listDisplay,
              isMain: f.isMain ?? 1,
              detailTable: f.detailTable,
            }));

          // 添加明细表字段
          for (let i = 0; i < detailTables.length; i++) {
            const dt = detailTables[i];
            // 从 dt.key 中提取原始的明细表索引；非法/超大值回退到顺序索引（防时间戳污染）
            const match = dt.key.match(/^dt-(\d+)$/);
            const parsed = match ? parseInt(match[1], 10) : NaN;
            const dtIdx = Number.isInteger(parsed) && parsed > 0 && parsed <= detailTables.length
              ? parsed
              : i + 1;
            for (const f of dt.fields) {
              if (systemFieldNames.has((f.fieldName || '').toLowerCase())) continue;
              allFieldsToSync.push({
                id: f.id,
                fieldName: f.fieldName,
                fieldLabel: f.fieldLabel,
                fieldDbName: f.fieldDbName,
                fieldHtmlType: f.fieldHtmlType,
                fieldType: f.fieldType,
                fieldDbType: f.fieldDbType,
                fieldLength: f.fieldLength,
                fieldDecimals: f.fieldDecimals,
                isRequired: f.isRequired,
                isReadOnly: f.isReadOnly,
                defaultValue: f.defaultValue,
                sort: f.sort,
                status: f.status,
                isSystemField: f.isSystemField,
                listDisplay: f.listDisplay,
                isMain: 0,
                detailTable: dtIdx,
              });
            }
          }

          console.log('[TableDesign] 同步表结构，传入字段数量:', allFieldsToSync.length);

          // 调用新接口，传入前端字段定义
          const result = await formApi.syncTableStructureWithFields(formId, allFieldsToSync);
          if (result.success) {
            message.success(result.msg || '数据库表同步成功');
            // 表结构同步完成后保存外键/索引配置（索引由后端同步物理 DDL）
            try {
              await formForeignKeyApi.save(
                String(formId),
                foreignKeys.filter(f => !!f.fieldCode && !!f.mainTable),
              );
              await formIndexApi.save(
                String(formId),
                indexes.filter(i => !!i.indexName && (i.indexFieldCodeList || []).length > 0),
              );
            } catch (configError: any) {
              console.error('[TableDesign] 外键/索引保存失败:', configError);
              message.error(`外键/索引保存失败: ${configError?.message || configError}`);
            }
            if (result.warnings && result.warnings.length > 0) {
              result.warnings.forEach((warning: string) => {
                message.warning(warning);
              });
            }
            // 同步成功后，重新加载字段定义，确保字段ID正确，避免下次保存重复创建
            console.log('[TableDesign] 同步成功，重新加载字段定义');
            const updatedFields = await fieldApi.getByFormId(formId);
            if (updatedFields && updatedFields.length > 0) {
              // 分离主表字段和明细表字段
              const mainFields: Partial<FieldDefinitionFormData>[] = [];
              const detailFieldsMap: { [key: number]: Partial<FieldDefinitionFormData>[] } = {};
              const systemFieldNames = new Set(['id', 'request_id', 'main_id', 'is_deleted', 'update_time', 'update_user', 'create_time', 'create_user', 'create_dept', 'tenant_id']);

              for (const f of updatedFields) {
                const fieldName = f.fieldName || f.field_name || f.fieldname || '';
                if (systemFieldNames.has(fieldName.toLowerCase())) continue;

                const isMain = f.isMain !== undefined ? f.isMain : (f.is_main !== undefined ? f.is_main : f.ismain);
                const detailTable = f.detailTable !== undefined ? f.detailTable : (f.detail_table !== undefined ? f.detail_table : f.detailtable);
                const fieldItem: Partial<FieldDefinitionFormData> = {
                  id: f.id,
                  fieldName: fieldName,
                  fieldLabel: f.fieldLabel || f.field_label || f.fieldlabel || f.fieldDbName || '',
                  fieldHtmlType: f.fieldHtmlType ?? f.field_html_type ?? f.fieldhtmltype ?? 1,
                  fieldType: f.fieldType ?? f.field_type ?? f.fieldtype ?? 1,
                  browType: f.browType ?? f.browtype ?? f.browserType ?? null,
                  fieldDbType: f.fieldDbType ?? f.field_db_type ?? f.fielddbtype ?? 'varchar',
                  fieldLength: f.fieldLength ?? f.field_length ?? f.fieldlen ?? 255,
                  fieldDecimals: f.fieldDecimals ?? f.field_decimals ?? f.decimaldigit ?? 0,
                  isRequired: f.isRequired ?? f.is_required ?? f.isnull ?? 0,
                  isReadOnly: f.isReadOnly ?? f.is_read_only ?? f.isreadonly ?? 0,
                  defaultValue: f.defaultValue ?? f.default_value ?? f.defaultvalue ?? '',
                  sort: f.sort ?? f.ds_order ?? f.dsOrder ?? 0,
                  status: f.status ?? 1,
                  isSystemField: f.isSystemField ?? f.is_system_field ?? f.issystemfield ?? 0,
                  listDisplay: f.listDisplay ?? f.list_display ?? f.listdisplay ?? 1,
                  isMain: isMain,
                  detailTable: detailTable,
                };

                if (isMain === 0 && detailTable) {
                  const dtIdx = Number(detailTable);
                  if (!detailFieldsMap[dtIdx]) detailFieldsMap[dtIdx] = [];
                  detailFieldsMap[dtIdx].push(fieldItem);
                } else {
                  mainFields.push(fieldItem);
                }
              }

              // 更新本地状态，确保字段ID正确
              setFields([...getDefaultSystemFields(), ...mainFields]);

              // 更新明细表字段（从 dt.key 中提取原始索引）
              const updatedDetailTables = detailTables.map((dt) => {
                const match = dt.key.match(/dt-(\d+)/);
                const dtIdx = match ? parseInt(match[1]) : 1;
                return {
                  ...dt,
                  fields: detailFieldsMap[dtIdx] || [],
                };
              });
              setDetailTables(updatedDetailTables);
              // 同步刚保存的选项，回填到内存字段
              attachOptionsToFields(formId);
            }
          } else {
            // 如果表中存在数据，显示友好的提示信息
            if (result.dataCount !== undefined && result.dataCount > 0) {
              message.warning({
                content: (
                  <div>
                    <p>{result.msg}</p>
                    <p style={{ marginTop: '8px', fontSize: '12px', color: '#666' }}>
                      请先清理表单关联的数据表中的数据，然后在表单设计页面点击「同步表结构」按钮重新同步。
                    </p>
                  </div>
                ),
                duration: 5,
              });
            } else {
              message.error(result.msg || '数据库表同步失败');
            }
          }
        }
      } catch (error) {
        console.error('同步数据库表失败:', error);
        message.warning('表单定义已保存，但数据库表同步失败，请手动同步');
      }
      // 6. 一次表单设置保存只在全部字段/选项/索引处理完成后生成一个版本
      //    采用摘要锁：先预览取得指纹/下一版本号/变更方案，再确认；服务端加锁重算不一致会拒绝
      if (formId) {
        try {
          const summary = '保存表单结构';
          let confirmed: any = null;
          for (let attempt = 0; attempt < 2; attempt++) {
            const preview = await previewFormVersion(formId, summary);
            confirmed = await confirmFormVersion(formId, {
              expectedFingerprint: preview.fingerprint,
              expectedNextVersionNo: preview.nextVersionNo,
              expectedPlanHash: preview.planHash,
              summary,
            });
            if (!confirmed?.conflict) {
              break;
            }
            if (attempt === 0) {
              console.warn('[TableDesign] 版本确认冲突，重新预览后再确认:', confirmed.conflictMessage);
            }
          }
          if (confirmed?.conflict) {
            message.warning(confirmed.conflictMessage || '表单结构版本确认冲突，请重新保存表单结构');
          }
        } catch (versionError: any) {
          console.error('[TableDesign] 记录表单结构版本失败:', versionError);
          message.error(
            `表单定义已保存，但结构版本记录失败：${versionError?.message || '未知错误'}。请到版本历史中检查`,
          );
        }
      }
      // 从流程设计新标签页进入：新建成功后回传表单信息，父页面自动刷新并选中
      if (searchParams.get('from') === 'workflow' && formId) {
        try {
          localStorage.setItem('workflowFormCreated', JSON.stringify({
            id: formId,
            formName: tableConfig.formName,
            at: Date.now(),
          }));
        } catch { /* 跨标签页通知失败不影响保存 */ }
      }
      // 内嵌模式：通知外层保存完成（回传表单ID）
      onSaved?.(formId);
    } catch (error) {
      console.error('保存失败:', error);
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  // 导出
  const handleExport = () => {
    const data = {
      table: tableConfig,
      fields: fields,
      sql: previewSql,
      formJson: previewFormJson ? JSON.parse(previewFormJson) : null,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tableConfig.tableName || 'table'}_design.json`;
    a.click();
    URL.revokeObjectURL(url);
    message.success('导出成功');
  };

  // ==================== 渲染 ====================

  // 页面主体内容：内嵌模式与独立页面共用
  const content = (
    <>
      <Tabs activeKey={activeTab} onChange={setActiveTab}>
        {/* ============ 设计器 Tab ============ */}
        <TabPane
          tab={<span><MenuOutlined /> 设计器</span>}
          key="design"
        >
          {/* ---- 表基本信息 ---- */}
          <Card title="表基本信息" size="small" style={{ marginBottom: 16 }}>
            {/* 新建表单时显示主表选择器 */}
            {!resolvedId && (
              <Row gutter={[24, 16]} style={{ marginBottom: 16 }}>
                <Col span={12}>
                  <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>
                    基于已有主表
                  </label>
                  <Select
                    showSearch
                    value={selectedSourceFormId || undefined}
                    onChange={handleSelectExistingForm}
                    placeholder="选择已有主表，自动带出字段和明细表..."
                    allowClear
                    style={{ width: '100%' }}
                    filterOption={(input, option) =>
                      (option?.label as string || '').toLowerCase().includes(input.toLowerCase())
                    }
                    options={(existingForms || []).map(f => ({
                      value: f.id,
                      label: `${f.formName} (${f.tableName})`,
                    }))}
                  />
                  <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>
                    选中后自动加载该表单的所有字段和明细表信息
                  </div>
                </Col>
              </Row>
            )}
            <Row gutter={[24, 16]}>
              <Col span={8}>
                <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>
                  表名 <span style={{ color: '#ff4d4f' }}>*</span>
                </label>
                <Input
                  value={tableConfig.tableName}
                  readOnly={true}
                  placeholder="自动生成，不可修改"
                  style={{ backgroundColor: '#f5f5f5' }}
                />
                <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>
                  命名规则：{tablePrefix}{'{'}N{'}'}，N 按来源自动累加
                </div>
              </Col>
              <Col span={8}>
                <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>
                  表单名称 <span style={{ color: '#ff4d4f' }}>*</span>
                </label>
                <Input
                  value={tableConfig.formName}
                  onChange={(e) => handleTableConfigChange('formName', e.target.value)}
                  placeholder="输入表单名称"
                />
              </Col>
              <Col span={4}>
                <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>状态</label>
                <Switch
                  checked={tableConfig.status === 1}
                  onChange={(checked) => handleTableConfigChange('status', checked ? 1 : 0)}
                  checkedChildren="启用"
                  unCheckedChildren="禁用"
                />
              </Col>
            </Row>
            <Row gutter={[24, 16]} style={{ marginTop: 8 }}>
              <Col span={8}>
                <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>建模目录</label>
                <TreeSelect
                  allowClear
                  showSearch
                  treeDefaultExpandAll
                  treeNodeFilterProp="title"
                  placeholder="请选择建模目录"
                  style={{ width: '100%' }}
                  value={selectedDirId}
                  treeData={modeDirTreeData}
                  onChange={async (dirId) => {
                    setSelectedDirId(dirId);
                    if (resolvedId) {
                      try {
                        await moveFormToDir(resolvedId, dirId);
                        message.success('建模目录已保存');
                      } catch (error: any) {
                        message.error(error?.message || '建模目录保存失败');
                      }
                    }
                  }}
                />
              </Col>
              <Col span={8}>
                <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>表描述</label>
                <Input.TextArea
                  value={tableConfig.description}
                  onChange={(e) => handleTableConfigChange('description', e.target.value)}
                  placeholder="输入表描述"
                  rows={2}
                />
              </Col>
            </Row>
          </Card>

          {/* ---- 字段列表表格 ---- */}
          <Card
            title={
              <Space>
                <DatabaseOutlined />
                <span>字段列表</span>
                <Tag color="blue">{fields.length}个字段</Tag>
              </Space>
            }
            size="small"
            extra={
              <Space>
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={handleAddField}>
                  新增字段
                </Button>
                <Button size="small" icon={<DeleteOutlined />} onClick={handleBatchDelete}>
                  批量删除
                </Button>
              </Space>
            }
          >
            {hasAnyTableData && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                title={`数据表已有数据（主表 ${tableDataCount} 条，明细表 ${Object.values(detailDataCounts).reduce((sum, count) => sum + count, 0)} 条），已存在字段不可修改或删除，只能新增字段。`}
              />
            )}
            {/* 字段属性子标签 */}
            {(() => {
              const scopedIndexes = indexes
                .map((item, i) => ({ ...item, _originIndex: i }))
                .filter((item) => Number(item.detailTable || 0) === indexScope);
              const indexFieldOptions = fieldsForScope(indexScope)
                .filter((f) => !!f.fieldName)
                .map((f) => ({
                  label: `${f.fieldName}${f.fieldLabel ? `（${f.fieldLabel}）` : ''}`,
                  value: f.fieldName as string,
                }));

              return (
                <Tabs
                  size="small"
                  activeKey={configTab}
                  onChange={setConfigTab}
                  tabBarStyle={{ marginBottom: 12 }}
                  items={[
                    { key: 'db', label: <span><DatabaseOutlined />数据库属性</span> },
                    {
                      key: 'fk',
                      label: <span><LinkOutlined />外键</span>,
                      children: (
                        <div>
                          <Space style={{ marginBottom: 12 }}>
                            <span>作用表：</span>
                            <Select
                              size="small"
                              style={{ width: 220 }}
                              value={fkScope}
                              options={scopeOptions}
                              onChange={(value) => setFkScope(Number(value))}
                            />
                            <span style={{ color: '#999', fontSize: 12 }}>
                              外键为元数据配置，不生成物理 FOREIGN KEY 约束
                            </span>
                          </Space>
                          <Table
                            size="small"
                            bordered
                            pagination={false}
                            rowKey={(record) => String(record.fieldName || '')}
                            dataSource={fieldsForScope(fkScope).filter((f) => !!f.fieldName)}
                            columns={[
                              { title: '字段编码', dataIndex: 'fieldName', width: 180 },
                              { title: '字段名称', dataIndex: 'fieldLabel', width: 180 },
                              {
                                title: '外键-主表名',
                                key: 'mainTable',
                                width: 280,
                                render: (_: any, record: any) => {
                                  const code = String(record.fieldName || '');
                                  const current = foreignKeys.find(
                                    (item) => Number(item.detailTable || 0) === fkScope && item.fieldCode === code,
                                  );
                                  return (
                                    <Select
                                      size="small"
                                      allowClear
                                      showSearch
                                      style={{ width: '100%' }}
                                      placeholder="请选择主表"
                                      value={current?.mainTable || undefined}
                                      options={foreignKeyTableOptions}
                                      onChange={(value) => upsertForeignKey(fkScope, code, { mainTable: value })}
                                    />
                                  );
                                },
                              },
                              {
                                title: '外键-主键字段',
                                key: 'mainField',
                                width: 160,
                                render: (_: any, record: any) => {
                                  const code = String(record.fieldName || '');
                                  const current = foreignKeys.find(
                                    (item) => Number(item.detailTable || 0) === fkScope && item.fieldCode === code,
                                  );
                                  return (
                                    <Select
                                      size="small"
                                      style={{ width: '100%' }}
                                      value={current?.mainField || 'id'}
                                      options={[{ label: 'id（主键）', value: 'id' }]}
                                      onChange={(value) => upsertForeignKey(fkScope, code, { mainField: value })}
                                    />
                                  );
                                },
                              },
                            ]}
                          />
                        </div>
                      ),
                    },
                    {
                      key: 'index',
                      label: <span><KeyOutlined />索引</span>,
                      children: (
                        <div>
                          <Space style={{ marginBottom: 12 }}>
                            <span>作用表：</span>
                            <Select
                              size="small"
                              style={{ width: 220 }}
                              value={indexScope}
                              options={scopeOptions}
                              onChange={(value) => setIndexScope(Number(value))}
                            />
                            <Button
                              size="small"
                              type="primary"
                              icon={<PlusOutlined />}
                              onClick={() => setIndexes((prev) => [
                                ...prev,
                                {
                                  detailTable: indexScope,
                                  indexName: '',
                                  indexType: 'normal',
                                  indexFieldCodeList: [],
                                },
                              ])}
                            >
                              新增索引
                            </Button>
                            <span style={{ color: '#999', fontSize: 12 }}>
                              保存时同步物理索引，删除索引只处理本页配置过的名称
                            </span>
                          </Space>
                          <Table
                            size="small"
                            bordered
                            pagination={false}
                            rowKey={(record) => `index-${record._originIndex}`}
                            dataSource={scopedIndexes}
                            columns={[
                              {
                                title: '索引名称',
                                key: 'indexName',
                                width: 200,
                                render: (_: any, record: any) => (
                                  <Input
                                    size="small"
                                    value={record.indexName}
                                    placeholder="idx_xxx"
                                    onChange={(e) => updateIndexAt(record._originIndex, { indexName: e.target.value })}
                                  />
                                ),
                              },
                              {
                                title: '索引类型',
                                key: 'indexType',
                                width: 140,
                                render: (_: any, record: any) => (
                                  <Select
                                    size="small"
                                    style={{ width: '100%' }}
                                    value={record.indexType || 'normal'}
                                    options={[
                                      { label: '普通索引', value: 'normal' },
                                      { label: '唯一索引', value: 'unique' },
                                    ]}
                                    onChange={(value) => updateIndexAt(record._originIndex, { indexType: value })}
                                  />
                                ),
                              },
                              {
                                title: '索引字段',
                                key: 'indexFieldCodeList',
                                render: (_: any, record: any) => (
                                  <Select
                                    size="small"
                                    mode="multiple"
                                    style={{ width: '100%' }}
                                    placeholder="请选择字段"
                                    value={record.indexFieldCodeList || []}
                                    options={indexFieldOptions}
                                    onChange={(value) => updateIndexAt(record._originIndex, { indexFieldCodeList: value })}
                                  />
                                ),
                              },
                              {
                                title: '操作',
                                key: 'action',
                                width: 80,
                                render: (_: any, record: any) => (
                                  <Button
                                    type="link"
                                    size="small"
                                    danger
                                    icon={<DeleteOutlined />}
                                    onClick={() => setIndexes((prev) => prev.filter((_, i) => i !== record._originIndex))}
                                  />
                                ),
                              },
                            ]}
                          />
                        </div>
                      ),
                    },
                  ]}
                />
              );
            })()}

            {configTab === 'db' && (
              <>
            {/* 字段表格 */}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext
                items={fields.map((_, idx) => `field-${idx}`)}
                strategy={verticalListSortingStrategy}
              >
                <Table
                  dataSource={fields}
                  columns={columns}
                  rowKey={(_, index) => `field-${index}`}
                  pagination={false}
                  size="small"
                  bordered
                  scroll={{ x: 1300 }}
                  rowSelection={rowSelection}
                  components={{
                    body: {
                      row: (props: any) => {
                        const rowIndex = fields.findIndex(
                          (_, idx) => props['data-row-key'] === `field-${idx}`
                        );
                        if (rowIndex === -1) return <tr {...props} />;
                        return <DragableTableRow index={rowIndex}>{props.children}</DragableTableRow>;
                      },
                    },
                  }}
                  onRow={(_, index) => ({
                    style: { cursor: 'grab' },
                  })}
                  locale={{
                    emptyText: (
                      <div style={{ padding: 20 }}>
                        <p>暂无字段，点击"新增字段"开始设计</p>
                      </div>
                    ),
                  }}
                />
              </SortableContext>
            </DndContext>

            <Divider />
              </>
            )}

            {/* ---- 明细表区域 ---- */}
            <Card
              title={
                <Space>
                  <AppstoreOutlined />
                  <span>明细表</span>
                  <Tag color="blue">{detailTables.length}个明细表</Tag>
                </Space>
              }
              size="small"
              style={{ marginTop: 16 }}
              extra={
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={handleAddDetailTable}>
                  新增明细表
                </Button>
              }
            >
              {detailTables.length > 0 ? (
                <Tabs
                  activeKey={activeDetailTab}
                  onChange={setActiveDetailTab}
                  type="card"
                >
                  {detailTables.map(dt => (
                    <TabPane
                      tab={
                        <span>
                          {dt.config.tableName}
                          <CloseOutlined
                            style={{ marginLeft: 8, fontSize: 10, color: '#999', cursor: 'pointer' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveDetailTable(dt.key);
                            }}
                          />
                        </span>
                      }
                      key={dt.key}
                    >
                      {/* 明细表基本信息 */}
                      <Card title="明细表基本信息" size="small" style={{ marginBottom: 16 }} bordered={false}>
                        <Row gutter={[24, 16]}>
                          <Col span={8}>
                            <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>
                              明细表名 <span style={{ color: '#ff4d4f' }}>*</span>
                            </label>
                            <Input
                              value={dt.config.tableName}
                              onChange={(e) => {
                                setDetailTables(prev => prev.map(t =>
                                  t.key === dt.key ? { ...t, config: { ...t.config, tableName: e.target.value } } : t
                                ));
                              }}
                              placeholder="如：form_table_detail"
                            />
                          </Col>
                          <Col span={8}>
                            <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>
                              明细表描述 <span style={{ color: '#ff4d4f' }}>*</span>
                            </label>
                            <Input
                              value={dt.config.formName}
                              onChange={(e) => {
                                setDetailTables(prev => prev.map(t =>
                                  t.key === dt.key ? { ...t, config: { ...t.config, formName: e.target.value } } : t
                                ));
                              }}
                              placeholder="输入明细表描述"
                            />
                          </Col>
                          <Col span={4}>
                            <label style={{ display: 'block', marginBottom: 6, fontWeight: 500 }}>状态</label>
                            <Switch
                              checked={dt.config.status === 1}
                              onChange={(checked) => {
                                setDetailTables(prev => prev.map(t =>
                                  t.key === dt.key ? { ...t, config: { ...t.config, status: checked ? 1 : 0 } } : t
                                ));
                              }}
                              checkedChildren="启用"
                              unCheckedChildren="禁用"
                            />
                          </Col>
                        </Row>
                      </Card>

                      {/* 明细表字段列表 */}
                      <Card
                        title={
                          <Space>
                            <DatabaseOutlined />
                            <span>明细表字段列表</span>
                            <Tag color="blue">{dt.fields.length}个字段</Tag>
                          </Space>
                        }
                        size="small"
                        bordered={false}
                        extra={
                          <Space>
                            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={handleAddDetailField}>
                              新增字段
                            </Button>
                            <Button size="small" icon={<DeleteOutlined />} onClick={handleBatchDeleteDetail}>
                              批量删除
                            </Button>
                          </Space>
                        }
                      >
                        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDetailDragEnd}>
                          <SortableContext
                            items={dt.fields.map((_, idx) => `detail-field-${idx}`)}
                            strategy={verticalListSortingStrategy}
                          >
                            <Table
                              dataSource={dt.fields}
                              columns={detailColumns}
                              rowKey={(_, index) => `detail-field-${index}`}
                              pagination={false}
                              size="small"
                              bordered
                              scroll={{ x: 1300 }}
                              rowSelection={getDetailRowSelection()}
                              components={{
                                body: {
                                  row: (props: any) => {
                                    const rowIndex = dt.fields.findIndex(
                                      (_, idx) => props['data-row-key'] === `detail-field-${idx}`
                                    );
                                    if (rowIndex === -1) return <tr {...props} />;
                                    return <DragableTableRow index={rowIndex} idPrefix="detail-field">{props.children}</DragableTableRow>;
                                  },
                                },
                              }}
                              onRow={(_, index) => ({
                                style: { cursor: 'grab' },
                              })}
                              locale={{
                                emptyText: (
                                  <div style={{ padding: 20 }}>
                                    <p>暂无字段，点击"新增字段"开始设计</p>
                                  </div>
                                ),
                              }}
                            />
                          </SortableContext>
                        </DndContext>
                      </Card>
                    </TabPane>
                  ))}
                </Tabs>
              ) : (
                <Empty description="暂无明细表，点击右上角 + 按钮新增" />
              )}
            </Card>
          </Card>
        </TabPane>

        {/* ============ 预览 Tab ============ */}
        <TabPane
          tab={<span><EyeOutlined /> 预览</span>}
          key="preview"
        >
          <Tabs>
            <TabPane tab={<span><CodeOutlined /> SQL</span>} key="sql">
              <div>
                <Button type="primary" style={{ marginBottom: 12 }} onClick={generatePreviewSql}>
                  生成 SQL
                </Button>
                <pre
                  style={{
                    padding: 16,
                    background: '#1e1e1e',
                    color: '#d4d4d4',
                    borderRadius: 4,
                    overflow: 'auto',
                    fontSize: 13,
                    lineHeight: 1.6,
                  }}
                >
                  {previewSql || '点击生成 SQL 按钮预览'}
                </pre>
              </div>
            </TabPane>
            <TabPane tab={<span><FileTextOutlined /> JSON</span>} key="json">
              <div>
                <Button type="primary" style={{ marginBottom: 12 }} onClick={generatePreviewFormJson}>
                  生成表单 JSON
                </Button>
                <pre
                  style={{
                    padding: 16,
                    background: '#f5f5f5',
                    borderRadius: 4,
                    overflow: 'auto',
                    maxHeight: 500,
                  }}
                >
                  {previewFormJson || '点击生成表单 JSON 按钮预览'}
                </pre>
              </div>
            </TabPane>
          </Tabs>
        </TabPane>

      </Tabs>

      {/* 浏览按钮预览弹窗（设计态）：内容走共享组件 + 真实数据，预览值不落库 */}
      <BrowserTypePreview
        open={browserPreviewVisible}
        fieldLabel={browserPreviewField?.label || ''}
        browserType={browserPreviewField?.type || 1}
        onClose={() => setBrowserPreviewVisible(false)}
      />

      {/* 浏览按钮类型选择器（分类弹窗） */}
      <BrowserTypePicker
        visible={typePickerVisible}
        currentTypeId={pickerContext?.currentType}
        onConfirm={(typeId, typeLabel) => {
          // 更新字段类型值
          if (pickerContext) {
            // browType 记录 既有规范 35+ 浏览按钮类型编号（1/161人员、2/17部门、18/23分部、3角色、4岗位…），
            // 表单填报时按它弹出对应的人员/组织选择弹窗（优先级高于 fieldType）
            if (pickerContext.isDetail) {
              handleDetailFieldChange(pickerContext.index, 'fieldType', typeId);
              handleDetailFieldChange(pickerContext.index, 'browType', typeId);
              const dbType = getDbTypeByFieldType(3, typeId);
              handleDetailFieldChange(pickerContext.index, 'fieldDbType', dbType);
            } else {
              handleFieldChange(pickerContext.index, 'fieldType', typeId);
              handleFieldChange(pickerContext.index, 'browType', typeId);
              const dbType = getDbTypeByFieldType(3, typeId);
              handleFieldChange(pickerContext.index, 'fieldDbType', dbType);
            }
          }
          // 关闭选择器并打开预览
          setTypePickerVisible(false);
          setBrowserPreviewField({
            label: pickerContext?.fieldLabel || typeLabel,
            type: typeId,
          });
          setBrowserPreviewVisible(true);
        }}
        onCancel={() => setTypePickerVisible(false)}
      />

      {/* 选择框/复选框 选项配置弹窗 */}
      <Modal
        title="选项配置（下拉框 / 单选框 / 复选框）"
        open={optionModal.open}
        footer={null}
        width={760}
        onCancel={closeOptionModal}
      >
        {optionModal.open &&
          (() => {
            const optField = optionModal.isDetail
              ? detailTables.find(dt => dt.key === activeDetailTab)?.fields[optionModal.index]
              : fields[optionModal.index];
            if (!optField) return null;
            return (
              <FieldOptionManager
                fieldId={optField.id}
                formId={tableConfig.id}
                options={optField.options || []}
                onChange={opts => {
                  if (optionModal.isDetail) {
                    handleDetailFieldChange(optionModal.index, 'options', opts);
                  } else {
                    handleFieldChange(optionModal.index, 'options', opts);
                  }
                }}
              />
            );
          })()}
      </Modal>
    </>
  );

  // 内嵌模式：不套 PageContainer 外框、不做路由跳转，只保留「保存 / 关闭」
  if (embedded) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 16px',
            borderBottom: '1px solid #f0f0f0',
          }}
        >
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
            保存
          </Button>
          {onClose && <Button onClick={onClose}>关闭</Button>}
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>{content}</div>
      </div>
    );
  }

  // 独立页面模式：原有 PageContainer 外框
  return (
    <PageContainer
      title="低代码表设计器"
      extra={
        <Space>
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
            保存
          </Button>
          <Button icon={<EyeOutlined />} onClick={() => { generatePreviewSql(); generatePreviewFormJson(); setActiveTab('preview'); }}>
            预览
          </Button>
          <Button icon={<CodeOutlined />} onClick={handleExport}>
            导出
          </Button>
          <Button onClick={() => navigate('/formmode/formmanage')}>
            返回
          </Button>
        </Space>
      }
    >
      {content}
    </PageContainer>
  );
};

export default TableDesign;
