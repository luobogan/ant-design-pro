/**
 * 表单建模模块类型定义
 */

// ==================== 枚举定义 ====================

/** 字段HTML类型（fieldHtmlType）编码，与字段类型单一来源保持一致 */
export enum FieldHtmlType {
  /** 文本字段 */
  TEXT = 1,
  /** 多行文本 */
  TEXTAREA = 2,
  /** 浏览按钮 */
  BROWSER = 3,
  /** 选择框 */
  SELECT = 4,
  /** 附件上传 */
  ATTACHMENT = 5,
  /** 复选框 */
  CHECKBOX = 6,
  /** 特殊字段 */
  SPECIAL = 7,
  /** 布局组件 */
  LAYOUT = 8,
  /** 正文 */
  CONTENT = 9,
}

/** 字段HTML类型编码，兼容后端返回的字符串 */
export type FieldHtmlTypeCode = FieldHtmlType | number | string;

/** 非浏览按钮类字段的详细类型（fieldType）编码 */
export enum FieldType {
  /** 单行文本 */
  TEXT_SINGLE = 1,
  /** 多行文本 */
  TEXT_MULTI = 2,
  /** 保密字段 */
  TEXT_PASSWORD = 3,
  /** 整数 */
  TEXT_INT = 4,
  /** 浮点数 */
  TEXT_FLOAT = 5,
  /** 金额转换 */
  TEXT_AMOUNT = 6,
  /** 金额千分位 */
  TEXT_THOUSANDS = 7,

  /** 多行文本（fieldHtmlType=2） */
  TEXTAREA_MULTI = 1,

  /** 下拉框 */
  SELECT_DROPDOWN = 1,
  /** 单选框 */
  SELECT_RADIO = 2,
  /** 复选框 */
  SELECT_CHECKBOX = 3,

  /** 附件上传 */
  ATTACHMENT_UPLOAD = 1,
  /** 图片上传 */
  ATTACHMENT_IMAGE = 2,

  /** 复选框 */
  CHECKBOX_SINGLE = 1,

  /** 自定义链接 */
  SPECIAL_LINK = 1,
  /** 描述性文字 */
  SPECIAL_DESC = 2,
  /** 日期 */
  SPECIAL_DATE = 3,
  /** 时间 */
  SPECIAL_TIME = 4,

  /** 布局组件 */
  LAYOUT_COMPONENT = 14,
}

/**
 * 字段详细类型编码。
 * 浏览按钮细类使用独立编号空间，直接以数值或字符串承载，不做枚举限制。
 */
export type FieldTypeCode = FieldType | number | string;

/** 字段数据库类型（fielddbtype） */
export enum FieldDbType {
  /** 整数 */
  INT = 'int',
  /** 小数 */
  DECIMAL = 'decimal',
  /** 字符串 */
  VARCHAR = 'varchar',
  /** 长文本 */
  TEXT = 'text',
  /** 日期 */
  DATE = 'date',
  /** 时间 */
  DATETIME = 'datetime',
  /** 浮点数 */
  FLOAT = 'float',
  /** 双精度 */
  DOUBLE = 'double',
  /** 长整型 */
  BIGINT = 'bigint',
}

/** 表单状态 */
export enum FormStatus {
  /** 禁用 */
  DISABLED = 0,
  /** 启用 */
  ENABLED = 1,
}

/** 字段状态 */
export enum FieldStatus {
  /** 禁用 */
  DISABLED = 0,
  /** 启用 */
  ENABLED = 1,
}

// ==================== 表单管理 ====================

/** 表单定义 */
export interface WorkflowBill {
  /** 表单ID */
  id: string;
  /** 表单名称 */
  formName: string;
  /** 数据库表名 */
  tableName: string;
  /** 表单类型：0-自定义表单（表设计器创建） 1-系统表单（平台预置） */
  formType?: number;
  /** 表单描述 */
  description?: string;
  /** 状态：0-禁用，1-启用 */
  status: FormStatus;
  /** 模块ID */
  moduleId?: string;
  /** 模块名称 */
  moduleName?: string;
  /** 创建时间 */
  createTime: string;
  /** 更新时间 */
  updateTime?: string;
  /** 创建人 */
  createUser?: string;
  /** 更新人 */
  updateUser?: string;
}

/** 表单表单数据（新增/编辑） */
/** 历史页面别名：表单定义数据模型与 WorkflowBill 一致 */
export type FormDefinition = WorkflowBill;
/** 历史页面别名：表单定义提交数据与 WorkflowBillFormData 一致 */
export type FormDefinitionFormData = WorkflowBillFormData;

export interface WorkflowBillFormData {
  /** 表单ID（编辑时必填） */
  id?: string;
  /** 表单名称 */
  formName: string;
  /** 数据库表名 */
  tableName: string;
  /** 表单类型：0-自定义表单 1-系统表单（新建自定义表时可不传，默认 0） */
  formType?: number;
  /** 表单描述 */
  description?: string;
  /** 状态：0-禁用，1-启用 */
  status?: FormStatus;
  /** 模块ID */
  moduleId?: string;
  /** 明细表数量 */
  detailTableCount?: number;
}

// ==================== 字段管理 ====================

/** 字段定义 */
export interface FieldDefinition {
  /** 字段ID */
  id: string;
  /** 表单ID */
  formId: string;
  /** 字段名称（数据库字段名） */
  fieldName: string;
  /** 字段标签（显示名称） */
  fieldLabel: string;
  /** 字段HTML类型（fieldhtmltype） */
  fieldHtmlType: FieldHtmlTypeCode;
  /** 字段详细类型（type）；浏览按钮细类使用独立编号空间 */
  fieldType: FieldTypeCode;
  /** 字段数据库类型（fielddbtype） */
  fieldDbType: string;
  /** 浏览按钮类型（browtype，浏览按钮字段专用） */
  browType?: string | number | null;
  /** 浏览框 URL ID（browserurlid） */
  browserUrlId?: number | null;
  /** 字段长度 */
  fieldLength?: number;
  /** 小数位数 */
  fieldDecimals?: number;
  /** 是否必填：0-否，1-是（既有规范标准字段 ismand） */
  isRequired: number;
  /** 是否只读：0-否，1-是 */
  isReadOnly: number;
  /** 是否禁用：0-否，1-是 */
  isDisabled?: number;
  /** 前端习惯字段别名（兼容历史页面） */
  required?: number;
  readonly?: number;
  fieldDbName?: string;
  field_name?: string;
  fieldname?: string;
  field_label?: string;
  fieldlabel?: string;
  field_db_name?: string;
  fielddbname?: string;
  field_html_type?: FieldHtmlTypeCode;
  fieldhtmltype?: FieldHtmlTypeCode;
  field_type?: FieldTypeCode;
  fieldtype?: FieldTypeCode;
  browtype?: string | number | null;
  browserType?: string | number | null;
  field_db_type?: string;
  fielddbtype?: string;
  field_length?: number;
  fieldlen?: number;
  field_decimals?: number;
  decimaldigit?: number;
  is_required?: number;
  isnull?: number;
  is_read_only?: number;
  isreadonly?: number;
  default_value?: string;
  defaultvalue?: string;
  is_main?: number;
  ismain?: number;
  detail_table?: string;
  detailtable?: string;
  is_system_field?: number;
  issystemfield?: number;
  list_display?: number;
  listdisplay?: number;
  ds_order?: number;
  dsOrder?: number;
  /** 默认值 */
  defaultValue?: string;
  /** 排序 */
  sort: number;
  /** 校验规则（JSON字符串） */
  validateRule?: string;
  /** 字段描述 */
  description?: string;
  /** 状态：0-禁用，1-启用 */
  status?: FieldStatus | number;
  /** 创建时间 */
  createTime: string;
  /** 更新时间 */
  updateTime?: string;
  /** 选项列表（用于选择框、单选、多选等） */
  options?: FieldOption[];

  // ==================== 既有规范标准字段 ====================

  /** 文本高度（多行文本使用） */
  textHeight?: number;
  /** 是否必填（既有规范标准字段名 ismand） */
  isMand?: number;
  /** 显示顺序（既有规范标准字段名 fieldorder） */
  fieldOrder?: number;
  /** 是否启用：0-否，1-是 */
  isUsed?: number;
  /** 快速录入类型 */
  quickType?: number;
  /** 导入验证类型：0不验证 1电话 2手机 3邮编 4身份证 5日期 6时间 7email 8自定义 */
  impCheck?: number;
  /** 验证表达式（正则表达式） */
  checkExpression?: string;
  /** 提示信息（输入框占位符） */
  placeholder?: string;
  /** 是否记录字段修改日志：0-否，1-是 */
  needLog?: number;
  /** 是否允许Excel导入：0-否，1-是 */
  needExcel?: number;
  /** 扩展属性（JSON格式） */
  extend?: FieldExtend;
  /** 是否主表字段：1主表 0明细表（ismain） */
  isMain?: number;
  /** 明细表索引（detailtable，1 起算；isMain=0 时有效） */
  detailTable?: number;
  /** 是否系统字段：0-否，1-是 */
  isSystemField?: number;
  /** 列表显示：0-否，1-是 */
  listDisplay?: number;
  /** 字段提示信息 */
  fieldMsg?: string;
  /** 是否唯一：0-否，1-是 */
  isUnique?: number;
  /** 选项配置（序列化字符串或选项数组） */
  selectItem?: string | FieldOption[] | null;
}

/** 字段选项配置（对标既有规范 selectItem 表） */
export interface FieldOption {
  /** 选项ID */
  id?: string;
  /** 字段ID */
  fieldId?: string;
  /** 表单ID */
  formId?: string;
  /** 选项值 */
  optionValue: string;
  /** 选项标签 */
  optionLabel: string;
  /** 显示顺序 */
  listOrder: number;
  /** 是否默认选中：0-否，1-是 */
  isDefault?: number;
}

/** 字段表单数据（新增/编辑） */
export interface FieldDefinitionFormData {
  /** 字段ID（编辑时必填） */
  id?: string;
  /** 表单ID */
  formId: string;
  /** 字段名称（数据库字段名） */
  fieldName: string;
  /** 字段标签（显示名称） */
  fieldLabel: string;
  /** 字段HTML类型（fieldhtmltype） */
  fieldHtmlType: FieldHtmlTypeCode;
  /** 字段详细类型（type）；浏览按钮细类使用独立编号空间 */
  fieldType: FieldTypeCode;
  /** 字段数据库类型（fielddbtype） */
  fieldDbType: string;
  /** 字段长度 */
  fieldLength?: number;
  /** 小数位数 */
  fieldDecimals?: number;
  /** 是否必填：0-否，1-是 */
  isRequired?: number;
  /** 是否只读：0-否，1-是 */
  isReadOnly?: number;
  /** 是否禁用：0-否，1-是 */
  isDisabled?: number;
  /** 默认值 */
  defaultValue?: string;
  /** 排序 */
  sort?: number;
  /** 兼容别名：历史页面使用 fieldDbName */
  fieldDbName?: string;
  /** 校验规则（JSON字符串） */
  validateRule?: string;
  /** 字段描述 */
  description?: string;
  /** 状态：0-禁用，1-启用 */
  status?: FieldStatus | number;
  /** 是否系统字段：0-否，1-是（系统字段不可删除，大部分属性只读） */
  isSystemField?: number;
  /** 列表显示：0-否，1-是（是否在列表中显示该字段） */
  listDisplay?: number;
  /** 选项列表 */
  options?: FieldOption[];
  /** 浏览按钮类型（browtype，按35+ 编号） */
  browType?: string | number | null;
  /** 浏览框 URL ID（browserurlid） */
  browserUrlId?: number | null;
  /** 所属明细表索引（0/null=主表，1=明细表1，2=明细表2...） */
  detailTable?: number;
  /** 是否主表字段：0-否（明细表字段），1-是（主表字段） */
  isMain?: number;
  /** 扩展属性（JSON格式） */
  extend?: FieldExtend;

  // ==================== 既有规范标准字段 ====================

  /** 文本高度（多行文本使用） */
  textHeight?: number;
  /** 是否必填（既有规范标准字段名 ismand） */
  isMand?: number;
  /** 显示顺序（既有规范标准字段名 fieldorder） */
  fieldOrder?: number;
  /** 是否启用：0-否，1-是 */
  isUsed?: number;
  /** 快速录入类型 */
  quickType?: number;
  /** 导入验证类型：0不验证，1电话，2手机，3邮编，4身份证，5日期，6时间，7email，8自定义 */
  impCheck?: number;
  /** 验证表达式（正则表达式） */
  checkExpression?: string;
  /** 提示信息（输入框占位符） */
  placeholder?: string;
  /** 是否记录字段修改日志：0-否，1-是 */
  needLog?: number;
  /** 是否允许Excel导入：0-否，1-是 */
  needExcel?: number;
  /** 字段提示信息 */
  fieldMsg?: string;
  /** 是否唯一：0-否，1-是 */
  isUnique?: number;
  /** 选项配置（序列化字符串或选项数组） */
  selectItem?: string | FieldOption[] | null;
}

// ==================== 字段扩展属性（对标既有规范 ModeFormFieldExtend 表） ====================

/** 字段扩展属性 */
export interface FieldExtend {
  /** 主键ID */
  id?: string;
  /** 字段ID */
  fieldId?: string;
  /** 表单ID */
  formId?: string;
  /** 扩展属性（JSON格式） */
  expendAttr?: string;
  /** 创建日期 */
  createDate?: string;
  /** 创建时间 */
  createTime?: string;
  /** 修改日期 */
  modifyDate?: string;
  /** 修改时间 */
  modifyTime?: string;
}

// ==================== 字段选项配置（对标既有规范 selectItem 表） ====================

/** 字段选项配置（修正：与后端 FieldOption.java 实体类一致） */
export interface FieldOption {
  /** 选项ID */
  id?: string;
  /** 字段ID */
  fieldId?: string;
  /** 表单ID */
  formId?: string;
  /** 选项值 */
  optionValue: string;
  /** 选项标签 */
  optionLabel: string;
  /** 显示顺序 */
  listOrder: number;
  /** 是否默认选中：0-否，1-是 */
  isDefault?: number;
}

// ==================== 表单数据 ====================

/** 表单数据 */
export interface FormDataRecord {
  /** 数据ID */
  id: string;
  /** 表单ID */
  formId: string;
  /** 创建时间 */
  createTime: string;
  /** 更新时间 */
  updateTime?: string;
  /** 创建人 */
  createUser?: string;
  /** 更新人 */
  updateUser?: string;
  /** 动态字段（根据字段定义） */
  [key: string]: any;
}

/** 表单数据表单数据（新增/编辑） */
export interface FormDataFormData {
  /** 数据ID（编辑时必填） */
  id?: string;
  /** 表单ID */
  formId: string;
  /** 动态字段（根据字段定义） */
  [key: string]: any;
}

// ==================== 通用类型 ====================

/** 分页参数 */
export interface PageParams {
  /** 当前页 */
  current: number;
  /** 每页条数 */
  pageSize: number;
}

/** 分页响应 */
export interface PageResponse<T> {
  /** 数据列表 */
  list: T[];
  /** 总条数 */
  total: number;
  /** 当前页 */
  current: number;
  /** 每页条数 */
  pageSize: number;
}

/** 通用响应 */
export interface ApiResponse<T = any> {
  /** 状态码 */
  code: number;
  /** 消息 */
  message: string;
  /** 数据 */
  data: T;
  /** 是否成功 */
  success: boolean;
}

/** 字段类型信息（用于字段类型选择） */
export interface FieldTypeInfo {
  /** HTML类型 */
  htmlType: FieldHtmlTypeCode;
  /** 详细类型 */
  type: FieldTypeCode;
  /** 类型名称 */
  name: string;
  /** 数据库类型 */
  dbType: string;
  /** 类型描述 */
  description?: string;
}

/** 浏览框类型信息（用于浏览框选择） */
export interface BrowserTypeInfo {
  /** 浏览框类型 */
  type: number;
  /** 类型名称 */
  name: string;
  /** 浏览框URL */
  url?: string;
  /** 类型描述 */
  description?: string;
}

/** 表单外键配置（元数据配置，不生成物理外键约束） */
export interface FormForeignKey {
  id?: string | number;
  formId?: string;
  /** 0=主表，>0=明细表序号 */
  detailTable?: number;
  /** 本表外键字段编码 */
  fieldCode: string;
  /** 外键主表名 */
  mainTable: string;
  /** 外键主键字段 */
  mainField: string;
}

/** 表单索引配置 */
export interface FormIndex {
  id?: string | number;
  formId?: string;
  /** 0=主表，>0=明细表序号 */
  detailTable?: number;
  /** 索引名称 */
  indexName: string;
  /** normal | unique */
  indexType: string;
  /** 索引字段编码列表（UI 使用数组，提交时逗号拼接） */
  indexFieldCodeList: string[];
}
