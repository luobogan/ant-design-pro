import { request } from '@umijs/max';
import type {
  WorkflowBill,
  WorkflowBillFormData,
  FieldDefinition,
  FieldDefinitionFormData,
  FieldExtend,
  FormDataRecord,
  FormDataFormData,
  PageParams,
  PageResponse,
  ApiResponse,
  FieldTypeInfo,
  BrowserTypeInfo,
  FieldHtmlType,
  FieldHtmlTypeCode,
  FieldType,
  FieldTypeCode,
  FieldDbType,
  FormStatus,
  FieldStatus,
  FieldOption,
  FormForeignKey,
  FormIndex,
} from './typings';

// 导出类型
export type {
  WorkflowBill,
  WorkflowBillFormData,
  FieldDefinition,
  FieldDefinitionFormData,
  FormDataRecord,
  FormDataFormData,
  PageParams,
  PageResponse,
  ApiResponse,
  FieldTypeInfo,
  BrowserTypeInfo,
  FieldHtmlType,
  FieldHtmlTypeCode,
  FieldType,
  FieldTypeCode,
  FieldDbType,
  FormStatus,
  FieldStatus,
  FieldOption,
  FormForeignKey,
  FormIndex,
};

// API 基础路径（对应 blade-formmode 微服务）
const API_BASE_PATH = '/api/blade-formmode';
const FORM_DEFINITION_BASE_URL = `${API_BASE_PATH}/form-definition`;
const FIELD_DEFINITION_BASE_URL = `${API_BASE_PATH}/field-definition`;
const FORM_DATA_BASE_URL = `${API_BASE_PATH}/form-data`;

// SpringBlade 响应格式
interface BladeResponse<T> {
  code: number;
  data: T;
  msg: string;
  success: boolean;
}

/**
 * 表单定义 API
 */
export const workflowBillApi = {
  /**
   * 获取表单列表
   */
  getList: async (params: PageParams & { formName?: string; status?: number }) => {
    const response = await request<BladeResponse<PageResponse<WorkflowBill>>>(
      FORM_DEFINITION_BASE_URL,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取所有表单（不分页）
   */
  getAll: async () => {
    const response = await request<BladeResponse<WorkflowBill[]>>(
      `${FORM_DEFINITION_BASE_URL}/all`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 获取表单详情
   */
  getById: async (id: string) => {
    const response = await request<BladeResponse<WorkflowBill>>(
      `${FORM_DEFINITION_BASE_URL}/${id}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 创建表单
   */
  create: async (data: WorkflowBillFormData, skipVersion = false) => {
    const response = await request<BladeResponse<WorkflowBill>>(FORM_DEFINITION_BASE_URL, {
      method: 'POST',
      data,
      params: skipVersion ? { skipVersion: true } : undefined,
    });
    return response.data;
  },

  /**
   * 更新表单
   */
  update: async (id: string, data: WorkflowBillFormData, skipVersion = false) => {
    const response = await request<BladeResponse<WorkflowBill>>(
      `${FORM_DEFINITION_BASE_URL}/${id}`,
      {
        method: 'PUT',
        data,
        params: skipVersion ? { skipVersion: true } : undefined,
      },
    );
    return response.data;
  },

  /**
   * 删除前检查：流程绑定情况 + 关联数据统计
   * 被流程设计绑定（或被流程实例占用）时 bound=true，前端据此提示并阻止删除
   */
  deleteCheck: async (id: string) => {
    const response = await request<BladeResponse<FormDeleteCheckResult>>(
      `${FORM_DEFINITION_BASE_URL}/${id}/delete-check`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 删除表单（级联清理字段/布局/扩展/选项与动态数据表）
   * @param force 强制删除（跳过流程绑定校验，仅审批流程服务不可用时使用）
   */
  delete: async (id: string, force?: boolean) => {
    return request(`${FORM_DEFINITION_BASE_URL}/${id}`, {
      method: 'DELETE',
      params: force ? { force: true } : undefined,
    });
  },

  /**
   * 批量删除表单（被流程占用的表单会被跳过，结果中返回原因）
   */
  batchDelete: async (ids: string[]) => {
    const response = await request<BladeResponse<BatchDeleteResult>>(
      `${FORM_DEFINITION_BASE_URL}/batch-delete`,
      {
        method: 'POST',
        data: { ids },
      },
    );
    return response.data;
  },

  /**
   * 更新表单状态
   */
  updateStatus: async (id: string, status: number) => {
    const response = await request<BladeResponse<WorkflowBill>>(
      `${FORM_DEFINITION_BASE_URL}/${id}/status`,
      {
        method: 'PUT',
        params: { status },
      },
    );
    return response.data;
  },

  /**
   * 获取下一个自增表名
   * 规则：flow→flowtable_main_{N}，mode→modetable_main_{N}，默认 formtable_main_{N}
   */
  getNextTableName: async (source?: 'flow' | 'mode' | string) => {
    const response = await request<BladeResponse<string>>(
      `${FORM_DEFINITION_BASE_URL}/next-table-name`,
      { method: 'GET', params: source ? { source } : undefined },
    );
    return response.data;
  },

  /**
   * 检查表名是否存在
   */
  checkTableName: async (tableName: string, excludeId?: string) => {
    const response = await request<BladeResponse<boolean>>(
      `${FORM_DEFINITION_BASE_URL}/check-table-name`,
      {
        method: 'GET',
        params: { tableName, excludeId },
      },
    );
    return response.data;
  },

  /**
   * 创建数据库表
   */
  createTable: async (id: string) => {
    const response = await request<BladeResponse<string>>(
      `${FORM_DEFINITION_BASE_URL}/${id}/create-table`,
      {
        method: 'POST',
      },
    );
    return response;
  },

  /**
   * 同步数据库表结构（根据字段定义自动创建/更新表结构）
   * @param id 表单ID
   * @returns 同步结果，包含成功状态、消息和警告
   */
  syncTableStructure: async (id: string) => {
    const response = await request<BladeResponse<SyncResult>>(
      `${FORM_DEFINITION_BASE_URL}/${id}/sync-table-structure`,
      {
        method: 'POST',
      },
    );
    return response;
  },

  /**
   * 同步表结构（使用前端传入的字段定义）
   * @param id 表单ID
   * @param fields 前端传入的字段定义列表
   * @returns 同步结果，包含成功状态、消息和警告
   */
  syncTableStructureWithFields: async (id: string, fields: any[]) => {
    const response = await request<BladeResponse<SyncResult>>(
      `${FORM_DEFINITION_BASE_URL}/${id}/sync-table-structure-with-fields`,
      {
        method: 'POST',
        data: fields,
      },
    );
    return response;
  },

  /**
   * 删除明细表（包括数据库表和字段定义）
   * @param id 表单ID
   * @param detailIndex 明细表索引（从1开始）
   * @returns 删除结果
   */
  deleteDetailTable: async (id: string, detailIndex: number) => {
    const response = await request<BladeResponse<boolean>>(
      `${FORM_DEFINITION_BASE_URL}/${id}/detail-table/${detailIndex}`,
      {
        method: 'DELETE',
      },
    );
    return response;
  },
};

/**
 * 表单删除前检查结果
 */
export interface FormDeleteCheckResult {
  formId: string;
  formName: string;
  tableName?: string;
  /** 字段定义数量 */
  fieldCount: number;
  /** 表单布局数量 */
  layoutCount: number;
  /** 字段扩展属性数量 */
  extendCount: number;
  /** 字段选项数量 */
  optionCount: number;
  /** 动态数据表是否存在 */
  tableExists: boolean;
  /** 动态数据表已沉淀的数据行数 */
  dataCount: number;
  /** 是否被流程占用（流程定义绑定 或 已产生流程实例） */
  bound: boolean;
  /** 绑定校验是否失败（流程服务不可用） */
  checkFailed: boolean;
  definitionCount: number;
  instanceCount: number;
  definitionNames: string[];
  failReason?: string;
  /** 可直接展示的提示语 */
  message: string;
}

/**
 * 批量删除结果
 */
export interface BatchDeleteResult {
  deleted: number;
  failed: number;
  blocked: { id: string; formName?: string; reason?: string }[];
}

/**
 * 同步结果类型
 */
export interface SyncResult {
  success: boolean;
  msg: string;
  warnings?: string[];
  executedSql?: string[];
}

/** 入口归一：后端字段定义为字符串，前端按数值查表 */
const normalizeFieldType = (value: FieldTypeCode | null | undefined): number => {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const normalizeNumber = (value: unknown, fallback: number): number => {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

const normalizeBrowType = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  // 存量数据用 -1 表示“无浏览细类”，统一归一为 null
  if (!Number.isFinite(num) || num <= 0) return null;
  return String(num);
};

/** 选项载荷统一来源：优先使用已保存的 selectItem，其次序列化 options */
const normalizeSelectItem = (data: FieldDefinitionFormData): string | null => {
  if (data.selectItem !== null && data.selectItem !== undefined) {
    return typeof data.selectItem === 'string' ? data.selectItem : JSON.stringify(data.selectItem);
  }
  return Array.isArray(data.options) ? JSON.stringify(data.options) : null;
};

/** create/update 共用同一份载荷字段集，避免新增字段只在单侧发送 */
const buildFieldPayload = (data: FieldDefinitionFormData, id?: string): Record<string, any> => {
  const payload: Record<string, any> = {
    billId: data.formId ? String(data.formId) : '0',
    fieldName: data.fieldName,
    fieldLabel: data.fieldLabel || '',
    fieldDbName: data.fieldName,
    fieldHtmlType: normalizeNumber(data.fieldHtmlType, 0),
    fieldType: String(normalizeFieldType(data.fieldType)),
    fieldDbType: data.fieldDbType || 'varchar',
    fieldLen: normalizeNumber(data.fieldLength, 255),
    decimalDigit: normalizeNumber(data.fieldDecimals, 0),
    defaultValue: data.defaultValue || '',
    dsOrder: normalizeNumber(data.sort, 0),
    isNull: normalizeNumber(data.isRequired, 0),
    uniqueValue: normalizeNumber(data.isUnique, 0),
    fieldMsg: data.fieldMsg || '',
    browType: normalizeBrowType(data.browType),
    browserUrlId: normalizeNumber(data.browserUrlId, 0),
    selectItem: normalizeSelectItem(data),
    detailTable: normalizeNumber(data.detailTable, 0),
    isMain: normalizeNumber(data.isMain, 1),
    remark: data.description || '',
    textHeight: normalizeNumber(data.textHeight, 4),
    isMand: normalizeNumber(data.isMand ?? data.isRequired, 0),
    fieldOrder: normalizeNumber(data.fieldOrder ?? data.sort, 0),
    isUsed: normalizeNumber(data.isUsed, 1),
    description: data.description || '',
    quickType: normalizeNumber(data.quickType, 0),
    impCheck: normalizeNumber(data.impCheck, 0),
    checkExpression: data.checkExpression || '',
    placeholder: data.placeholder || '',
    needLog: normalizeNumber(data.needLog, 0),
    needExcel: normalizeNumber(data.needExcel, 0),
    isReadOnly: normalizeNumber(data.isReadOnly, 0),
    isSystemField: normalizeNumber(data.isSystemField, 0),
    listDisplay: normalizeNumber(data.listDisplay, 1),
    status: normalizeNumber(data.status, 1),
  };
  if (id !== undefined) {
    payload.id = normalizeNumber(id, 0);
  }
  return payload;
};

/**
 * 字段定义 API
 */
export const fieldDefinitionApi = {
  /**
   * 获取字段列表
   */
  getList: async (params: PageParams & { formId?: string; fieldLabel?: string; fieldHtmlType?: number }) => {
    const response = await request<BladeResponse<PageResponse<FieldDefinition>>>(
      FIELD_DEFINITION_BASE_URL,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 判断字段配置是否完成（至少一个可用字段）
   */
  isConfigured: async (formId: string) => {
    const response = await request<BladeResponse<boolean>>(
      `${FIELD_DEFINITION_BASE_URL}/configured/${formId}`,
      { method: 'GET' },
    );
    return !!response.data;
  },

  /**
   * 根据表单ID获取所有字段
   */
  getByFormId: async (formId: string) => {
    const response = await request<BladeResponse<FieldDefinition[]>>(
      `${FIELD_DEFINITION_BASE_URL}/by-form/${formId}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 按表单ID + 主/明细标记获取字段。
   *
   * <p>`getByFormId` 返回主表 + 全部明细表字段（isMain 0/1 混合）。
   * 数据权限「可见字段」只对应**主表**的动态列表列，明细表字段混进来会导致
   * 列头显示「主表无此列」、且这些字段永远无法保存 —— 故必须传 `isMain=1`。</p>
   */
  getByFormIdAndIsMain: async (formId: string, isMain: 0 | 1) => {
    const response = await request<BladeResponse<FieldDefinition[]>>(
      `${FIELD_DEFINITION_BASE_URL}/by-form/${formId}/is-main/${isMain}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 获取字段详情
   */
  getById: async (id: string) => {
    const response = await request<BladeResponse<FieldDefinition>>(
      `${FIELD_DEFINITION_BASE_URL}/${id}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 创建字段
   */
  create: async (data: FieldDefinitionFormData, skipVersion = false) => {
    const response = await request<BladeResponse<FieldDefinition>>(FIELD_DEFINITION_BASE_URL, {
      method: 'POST',
      data: buildFieldPayload(data),
      params: skipVersion ? { skipVersion: true } : undefined,
    });
    return response.data;
  },

  /**
   * 更新字段
   */
  update: async (id: string, data: FieldDefinitionFormData, skipVersion = false) => {
    const response = await request<BladeResponse<FieldDefinition>>(
      `${FIELD_DEFINITION_BASE_URL}/${id}`,
      {
        method: 'PUT',
        data: buildFieldPayload(data, id),
        params: skipVersion ? { skipVersion: true } : undefined,
      },
    );
    return response.data;
  },

  /**
   * 删除字段
   */
  delete: async (id: string, skipVersion = false) => {
    return request(`${FIELD_DEFINITION_BASE_URL}/${id}`, {
      method: 'DELETE',
      params: skipVersion ? { skipVersion: true } : undefined,
    });
  },

  /**
   * 批量删除字段
   * 传对象 {ids: string[]}，后端用 Map 接收
   */
  batchDelete: async (ids: string[]) => {
    return request(`${FIELD_DEFINITION_BASE_URL}/batch-delete`, {
      method: 'POST',
      data: { ids },
    });
  },

  /**
   * 更新字段排序
   */
  updateSort: async (id: string, sort: number) => {
    const response = await request<BladeResponse<FieldDefinition>>(
      `${FIELD_DEFINITION_BASE_URL}/${id}/sort`,
      {
        method: 'PUT',
        params: { sort },
      },
    );
    return response.data;
  },

  /**
   * 获取字段类型列表
   */
  getFieldTypes: async () => {
    const response = await request<BladeResponse<FieldTypeInfo[]>>(
      `${FIELD_DEFINITION_BASE_URL}/field-types`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 获取浏览框类型列表
   */
  getBrowserTypes: async () => {
    const response = await request<BladeResponse<BrowserTypeInfo[]>>(
      `${FIELD_DEFINITION_BASE_URL}/browser-types`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },
};

/**
 * 字段扩展属性 API（对标既有规范 ModeFormFieldExtend 表）
 */
export const fieldExtendApi = {
  /**
   * 根据字段ID获取扩展属性
   */
  getByFieldId: async (fieldId: string) => {
    const response = await request<BladeResponse<FieldExtend>>(
      `${API_BASE_PATH}/field-extend/by-field/${fieldId}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 根据表单ID获取扩展属性列表
   */
  getByFormId: async (formId: string) => {
    const response = await request<BladeResponse<FieldExtend[]>>(
      `${API_BASE_PATH}/field-extend/by-form/${formId}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 保存或更新字段扩展属性
   */
  save: async (data: FieldExtend) => {
    const response = await request<BladeResponse<FieldExtend>>(
      `${API_BASE_PATH}/field-extend/save`,
      {
        method: 'POST',
        data,
      },
    );
    return response.data;
  },

  /**
   * 删除字段扩展属性（根据字段ID）
   */
  deleteByFieldId: async (fieldId: string) => {
    return request(`${API_BASE_PATH}/field-extend/by-field/${fieldId}`, {
      method: 'DELETE',
    });
  },
};

/**
 * 字段选项配置 API（对标既有规范 selectItem 表）
 */
export const fieldOptionApi = {
  /**
   * 根据字段ID获取选项列表
   */
  getByFieldId: async (fieldId: string) => {
    const response = await request<BladeResponse<FieldOption[]>>(
      `${API_BASE_PATH}/field-option/by-field/${fieldId}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 根据表单ID获取选项列表
   */
  getByFormId: async (formId: string) => {
    const response = await request<BladeResponse<FieldOption[]>>(
      `${API_BASE_PATH}/field-option/by-form/${formId}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 保存字段选项列表（先删除再插入）
   */
  saveOptions: async (fieldId: string, formId: string, options: FieldOption[]) => {
    const response = await request<BladeResponse<boolean>>(
      `${API_BASE_PATH}/field-option/save`,
      {
        method: 'POST',
        params: { fieldId, formId },
        data: options,
      },
    );
    return response.data;
  },

  /**
   * 删除字段选项（根据字段ID）
   */
  deleteByFieldId: async (fieldId: string) => {
    return request(`${API_BASE_PATH}/field-option/by-field/${fieldId}`, {
      method: 'DELETE',
    });
  },
};

/** 外键配置 API（元数据，不生成物理外键） */
export const formForeignKeyApi = {
  getByFormId: async (formId: string) => {
    const response = await request<BladeResponse<FormForeignKey[]>>(
      `${API_BASE_PATH}/form-foreign-key/by-form/${formId}`,
      { method: 'GET' },
    );
    return response.data;
  },
  save: async (formId: string, list: FormForeignKey[]) => {
    const response = await request<BladeResponse<boolean>>(
      `${API_BASE_PATH}/form-foreign-key/save`,
      {
        method: 'POST',
        params: { formId },
        data: list,
      },
    );
    return response.data;
  },
};

/** 索引配置 API（保存时由后端同步物理索引） */
export const formIndexApi = {
  getByFormId: async (formId: string) => {
    const response = await request<BladeResponse<Array<Omit<FormIndex, 'indexFieldCodeList'> & { indexFieldCodeList: string }>>>(
      `${API_BASE_PATH}/form-index/by-form/${formId}`,
      { method: 'GET' },
    );
    return (response.data || []).map((item) => ({
      ...item,
      indexFieldCodeList: item.indexFieldCodeList
        ? item.indexFieldCodeList.split(',').map((f) => f.trim()).filter(Boolean)
        : [],
    }));
  },
  save: async (formId: string, list: FormIndex[]) => {
    const response = await request<BladeResponse<boolean>>(
      `${API_BASE_PATH}/form-index/save`,
      {
        method: 'POST',
        params: { formId },
        data: list.map((item) => ({
          ...item,
          indexFieldCodeList: (item.indexFieldCodeList || []).join(','),
        })),
      },
    );
    return response.data;
  },
};

/**
 * 表单数据 API
 */
export const formDataApi = {
  /**
   * 获取表单数据列表
   */
  getList: async (formId: string, params: PageParams & Record<string, any>) => {
    // 后端契约按：列表走 POST /form-data/page/{formId}（pageFormData，按 workflow_bill.table_name
    // 解析真实表名，可传 formId）。current/size 走查询参数，过滤条件走请求体。
    // 返回 Spring IPage 原生形态：{ records, total, size, current, pages }。
    const { current = 1, pageSize = 20, ...filters } = params || {};
    const response = await request<BladeResponse<any>>(
      `${FORM_DATA_BASE_URL}/page/${formId}`,
      {
        method: 'POST',
        params: { current, size: pageSize },
        data: filters,
      },
    );
    return response.data;
  },

  /**
   * 获取表单数据详情（按「表单ID + 数据ID」，不依赖模块，对应后端 GET /by-form）
   */
  getById: async (formId: string, id: string) => {
    const response = await request<BladeResponse<any>>(
      `${FORM_DATA_BASE_URL}/by-form?formId=${formId}&dataId=${id}`,
      {
        method: 'GET',
      },
    );
    return response.data;
  },

  /**
   * 创建表单数据
   */
  create: async (formId: string, data: FormDataFormData) => {
    const response = await request<BladeResponse<FormDataRecord>>(
      `${FORM_DATA_BASE_URL}/${formId}`,
      {
        method: 'POST',
        data,
      },
    );
    return response.data;
  },

  /**
   * 更新表单数据
   */
  update: async (formId: string, id: string, data: FormDataFormData) => {
    const response = await request<BladeResponse<FormDataRecord>>(
      `${FORM_DATA_BASE_URL}/${formId}/${id}`,
      {
        method: 'PUT',
        data,
      },
    );
    return response.data;
  },

  /**
   * 删除表单数据
   */
  delete: async (formId: string, id: string) => {
    // 后端契约按：按「表单ID + 数据ID」删除（不依赖模块），对应后端 DELETE /by-form
    return request(`${FORM_DATA_BASE_URL}/by-form?formId=${formId}&dataId=${id}`, {
      method: 'DELETE',
    });
  },

  /**
   * 批量删除表单数据
   */
  batchDelete: async (formId: string, ids: string[]) => {
    return request(`${FORM_DATA_BASE_URL}/${formId}/batch-delete`, {
      method: 'POST',
      data: { ids },
    });
  },

  /**
   * 读取明细表物理行（编辑态多行回显）：返回 { 明细表号: [行数据] }
   */
  getDetailData: async (formId: string, dataId: string) => {
    return request<BladeResponse<Record<string, any[]>>>(
      `${FORM_DATA_BASE_URL}/by-form/detail?formId=${formId}&dataId=${dataId}`,
      { method: 'GET' },
    );
  },

  /**
   * Excel 批量导入预览（不落库）：表单字段映射 + 流程级无需导入字段过滤
   */
  previewExcelImport: async (formId: string, file: File, skipFields?: string[], detailTable?: number) => {
    const form = new FormData();
    form.append('file', file);
    if (skipFields?.length) form.append('skipFields', skipFields.join(','));
    if (detailTable != null) form.append('detailTable', String(detailTable));
    return request<BladeResponse<any>>(`${FORM_DATA_BASE_URL}/${formId}/excel-import`, {
      method: 'POST',
      data: form,
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },

  /**
   * 确认 Excel 导入：批量写入业务表
   */
  confirmExcelImport: async (formId: string, rows: any[]) => {
    return request<BladeResponse<number>>(`${FORM_DATA_BASE_URL}/${formId}/excel-import/confirm`, {
      method: 'POST',
      data: { rows },
    });
  },

  /**
   * 获取表单字段定义
   */
  getFieldDefinitions: async (formId: string) => {
    // 后端契约按：改用字段管理已验证可用的 by-form 端点（按 workflow_billfield.billid 查字段），
    // 避免 form-data/{formId}/fields 把 formId 误当 modeId 查询导致永远返回空的问题；
    // 同时兼容无模块的迁移表单。
    return fieldDefinitionApi.getByFormId(formId);
  },
};

/**
 * 表单模块 API（真实后端：FormModeController @ /api/blade-formmode/mode）
 *
 * 可创建「表单 + 模块 + 物理表」（对应 既有规范 的 FormmodeFormAction）。
 */
export const formModeApi = {
  /**
   * 创建表单模块（表单 + 模块 + 可选字段，自生成负数 billId 与物理表 formtable_main_{billId}）。
   * 返回的 data.billid 即新建表单（workflow_bill）的 ID，可用于后续字段配置跳转。
   */
  create: async (data: {
    billname: string;
    modename: string;
    modedescription?: string;
    status?: number;
    modeTreeField?: number | null;
    fields?: any[] | null;
  }) => {
    const response = await request<BladeResponse<any>>(`${API_BASE_PATH}/mode`, {
      method: 'POST',
      data,
    });
    return response.data;
  },
};

/**
 * 浏览框 API（通用数据选择）
 *
 * ⚠️ 当前状态：以下 hrm/dept/role/{browserType} 四个方法**全项目无调用方**。
 *    人员/部门/分部/角色/岗位的选择数据已统一走
 *    `@/components/FormMode/personOrg.ts`（直接调用 blade-system 的
 *    user/dept/role/post 接口，带模块级缓存与并发去重），不再经由本组接口。
 *    保留定义仅为兼容后端既有契约；如后端下线对应接口，可一并移除。
 */
export const browserApi = {
  /**
   * 获取人力资源列表（⚠️ 未接入，见上方说明）
   */
  getHrmList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/hrm`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取部门列表
   */
  getDeptList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/dept`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取角色列表
   */
  getRoleList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/role`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取资产列表
   */
  getAssetList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/asset`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取客户列表
   */
  getCustomerList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/customer`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取项目列表
   */
  getProjectList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/project`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取文档列表
   */
  getDocList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/doc`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

  /**
   * 获取流程列表
   */
  getWorkflowList: async (params: PageParams & { name?: string }) => {
    const response = await request<BladeResponse<PageResponse<any>>>(
      `${API_BASE_PATH}/browser/workflow`,
      {
        method: 'GET',
        params,
      },
    );
    return response.data;
  },

    /**
     * 通用浏览框查询
     */
    getList: async (browserType: number, params: PageParams & { keyword?: string }) => {
      const response = await request<BladeResponse<PageResponse<any>>>(
        `${API_BASE_PATH}/browser/${browserType}`,
        {
          method: 'GET',
          params,
        },
      );
      return response.data;
    },

    /**
     * 通用浏览框数据查询（mode_browser 配置的数据源）
     */
    queryData: async (browserId: number) => {
      const response = await request<BladeResponse<any[]>>(
        `${API_BASE_PATH}/browser/data/${browserId}`,
        {
          method: 'POST',
          data: {},
        },
      );
      return response.data || [];
    },

    /**
     * 获取浏览按钮类型完整分类列表（35+种）
     * 用于前端 BrowserTypePicker 分类选择弹窗
     */
    getBrowserTypes: async () => {
      const response = await request<BladeResponse<any[]>>(
        `${API_BASE_PATH}/browser/types`,
        {
          method: 'GET',
        },
      );
      return response.data;
    },
};

/**
 * 既有规范 表单导入 API
 * 对应后端 LegacyFormImportController（/form-definition/legacy）
 */
export const legacyImportApi = {
  /**
   * 列出 既有规范 中可导入的自定义表单
   */
  listForms: async () => {
    const response = await request<BladeResponse<Array<Record<string, any>>>>(
      `${FORM_DEFINITION_BASE_URL}/legacy/forms`,
      { method: 'GET' },
    );
    return response.data;
  },

  /**
   * 导入指定 既有规范 表单（按 既有规范 表单ID）
   * @param legacyFormIds 既有规范 表单ID列表
   */
  importForms: async (legacyFormIds: number[]) => {
    const response = await request<BladeResponse<Array<Record<string, any>>>>(
      `${FORM_DEFINITION_BASE_URL}/legacy/import`,
      {
        method: 'POST',
        data: { legacyFormIds },
      },
    );
    return response.data;
  },
};

// 导出所有 API
export {
  workflowBillApi as formApi,
  fieldDefinitionApi as fieldApi,
  formDataApi as dataApi,
};

/**
 * 自定义函数 API（对标既有规范 workflow_formula 表）
 * 对应后端 WorkflowFormulaController（/api/blade-formmode/formula）
 */
export const customFormulaApi = {
  /**
   * 获取可用自定义函数列表（全局 + 表单作用域）
   */
  list: async (formId?: string) => {
    const response = await request<BladeResponse<any[]>>(`${API_BASE_PATH}/formula/list`, {
      method: 'GET',
      params: formId ? { formId } : undefined,
    });
    return (response.data || []) as any[];
  },

  /**
   * 保存或更新自定义函数
   * @param data 函数定义（无 id 为新增，含 id 为更新）
   * @param formId 表单ID（可选，新增时作为作用域）
   */
  save: async (data: Record<string, any>, formId?: string) => {
    const response = await request<BladeResponse<any>>(`${API_BASE_PATH}/formula/save`, {
      method: 'POST',
      params: formId ? { formId } : undefined,
      data,
    });
    return response.data;
  },

  /**
   * 删除自定义函数（逻辑删除）
   */
  remove: async (id: number) => {
    return request(`${API_BASE_PATH}/formula/${id}`, { method: 'DELETE' });
  },
};
