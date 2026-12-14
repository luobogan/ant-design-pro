import { pickPayload } from '@/utils/utils';
import { getToken, getTokenExpiresAt } from '@/utils/authority';

/**
 * 把接口返回统一剥成数组。
 * 兼容：① 普通数组 ② MyBatis Plus 分页对象 IPage（取 .records）③ 被 .data 包一层 ④ 空/异常。
 */
function extractList(res: any): any[] {
  const p = pickPayload(res);
  if (Array.isArray(p)) return p;
  if (p && Array.isArray(p.records)) return p.records;
  return [];
}
import * as userApi from '@/services/system/user';
import * as deptApi from '@/services/system/dept';
import * as roleApi from '@/services/authority/role';
import * as postApi from '@/pages/System/Post/service';
import { odocReceiveGroupApi, odocReceiveUnitApi, odocSecretRuleApi, odocConfigApi } from '@/services/workflow';
// 「相关资源」类浏览按钮的名称解析（流程标题 / 文档标题）。
// 二者只依赖 services，不反向依赖本文件，故无循环引用。
import { resolveInstanceNames } from './WfInstancePicker';
import { resolveDocNames } from './OdocDocPicker';

// ==================== 公文密级字段名（可配置） ====================
/**
 * 发文/收文表单中「密级」字段的字段名，用于在发文选主送/抄送单位时按密级过滤候选。
 * 默认值 'mj'（既有规范公文密级 browseType=260 的约定字段名）；后端 /odoc/config 可经 Nacos
 * 覆盖（blade.workflow.odoc.secret-level-field），无需改前端代码。若贵司表单把密级放在别的
 * 字段，也可给 PersonOrgField 传 secretLevelFieldName 属性逐字段覆盖。
 * 注意：该字段的值必须是密级**名**（公开/秘密/机密/绝密），与后端 OdocSecretLevel.levelOf 按。
 */
export const OdocPersonOrgConfig = {
  secretLevelFieldName: 'mj',
};

let configFetched = false;
/**
 * 从后端 /odoc/config 拉取可覆盖项（密级字段名等），覆盖前端默认值。幂等：只拉一次。
 * 模块加载即触发（无需等待结果）；选择器 openPicker 也会调用一次兜底。
 */
export function resolveOdocPersonOrgConfig(): void {
  if (configFetched) return;
  configFetched = true;
  odocConfigApi
    .getConfig()
    .then((res: any) => {
      const v = res?.data?.secretLevelFieldName;
      if (v && typeof v === 'string' && v.trim()) {
        OdocPersonOrgConfig.secretLevelFieldName = v.trim();
      }
    })
    .catch(() => {
      configFetched = false; // 失败时允许下次重试
    });
}
// 模块加载即异步拉取一次（fire-and-forget；未完成前 openPicker 读取回退默认 'mj'）
resolveOdocPersonOrgConfig();

/**
 * 统一「人员与组织」浏览框数据层（按BrowserBean）。
 *
 * 覆盖 6 类业务字段：操作者 / 指定人（人员）、指定部门、指定分部、指定角色、指定岗位。
 *
 * 数据源采用 blade-system 既有接口（真实数据，非 mock）：
 *  · 人员：GET /api/blade-system/user/list（分页拉全量，本地过滤）
 *  · 部门：GET /api/blade-system/dept/tree（含 children）
 *  · 角色：GET /api/blade-system/role/list
 *  · 岗位：GET /api/blade-system/post/list
 *  · 分部：blade 无独立分部体系 → 取部门树根节点（与流程设计器操作者一致）
 *
 * 值格式与 既有规范 完全一致：**id 逗号串**（隐藏域存值），显示时按 id → name 反查；
 * 反查不到时原样回退（兼容历史存的是名称串的数据）。
 */

// ==================== 类型元信息 ====================

/**
 * 浏览按钮候选类别。
 *
 * <p>前 6 类（hrm/dept/branch/role/post/unit）走组织架构数据 {@link OrgData}；
 * 后 3 类（wf/doc/file）是「相关资源」类浏览按钮（流程/文档/附件），候选来自各自业务接口
 * （流程实例检索 / 文档检索 / 附件上传），**不走 OrgData**，故 {@link itemsOfCategory} 返回空。</p>
 */
export type PersonOrgCategory =
  | 'hrm'
  | 'dept'
  | 'branch'
  | 'role'
  | 'post'
  | 'unit'
  | 'wf'
  | 'wfDef'
  | 'doc'
  | 'file'
  | 'project'
  | 'city'
  | 'custom'
  | 'regionCascade';

export interface PersonOrgItem {
  /** 主键（字符串，雪花 ID 防精度丢失） */
  id: string;
  /** 显示名 */
  name: string;
  /** 编码（账号/部门编码/角色别名等） */
  code?: string;
  /** 附加描述（部门·角色 等） */
  desc?: string;
  /** 所属部门 id（人员用，逗号串） */
  deptId?: string;
  raw?: any;
}

export interface BrowserTypeMeta {
  /** 浏览按钮类型（按35+ 类型编号） */
  browserType: number;
  label: string;
  /** 人员/组织类别；字典/文号类（browse=dict/number）无此类别 */
  category?: PersonOrgCategory;
  /** 是否多选 */
  multiple: boolean;
  /** 是否提供左侧分类树（人员/部门/分部提供） */
  tree: boolean;
  /** 公文字典/文号浏览：dict=按 dictType 取字典，number=取文号规则（走 DictNumberField） */
  browse?: 'dict' | 'number';
  /** browse=dict 时的字典类型（secret_level/urgency/doc_type/topic_type） */
  dictType?: string;
}

/**
 * 支持的浏览按钮类型表（按 BrowserButtonPreview 的编号；未列出的类型视为暂未实现）
 *
 * ⚠️ multiple 语义：只有带「多」的类型才是多选（多人力资源 / 多部门 / 多分部 / 多角色 …），
 *    基础类型（人力资源 1 / 部门 2 / 分部 18 / 角色 3 / 岗位 4）为**单选**。
 *    注：PersonOrgPicker 目前「默认多选」（multiple !== false），故需要按类型区分单/多选的
 *    调用方（如 Excel 预览 / 发起页）必须显式传入 multiple，见 fieldTypes.isBrowserTypeMultiple。
 */
export const BROWSER_TYPE_META: Record<number, BrowserTypeMeta> = {
  // 人员类
  1: { browserType: 1, label: '人力资源', category: 'hrm', multiple: false, tree: true },
  161: { browserType: 161, label: '多人力资源', category: 'hrm', multiple: true, tree: true },
  166: { browserType: 166, label: '角色人员', category: 'hrm', multiple: true, tree: true },
  167: { browserType: 167, label: '分权单人力资源', category: 'hrm', multiple: false, tree: true },
  168: { browserType: 168, label: '分权多人力资源', category: 'hrm', multiple: true, tree: true },
  // 组织类
  2: { browserType: 2, label: '部门', category: 'dept', multiple: false, tree: true },
  17: { browserType: 17, label: '多部门', category: 'dept', multiple: true, tree: true },
  19: { browserType: 19, label: '分权单部门', category: 'dept', multiple: false, tree: true },
  20: { browserType: 20, label: '分权多部门', category: 'dept', multiple: true, tree: true },
  18: { browserType: 18, label: '分部', category: 'branch', multiple: false, tree: true },
  21: { browserType: 21, label: '分权单分部', category: 'branch', multiple: false, tree: true },
  22: { browserType: 22, label: '分权多分部', category: 'branch', multiple: true, tree: true },
  23: { browserType: 23, label: '多分部', category: 'branch', multiple: true, tree: true },
  // 角色 / 岗位
  3: { browserType: 3, label: '角色', category: 'role', multiple: false, tree: false },
  163: { browserType: 163, label: '多角色', category: 'role', multiple: true, tree: false },
  4: { browserType: 4, label: '岗位', category: 'post', multiple: false, tree: false },
  // 收发文单位（odoc 公文）
  258: { browserType: 258, label: '收发文单位', category: 'unit', multiple: false, tree: true },
  259: { browserType: 259, label: '多收发文单位', category: 'unit', multiple: true, tree: true },
  // 公文规范字典（odoc，走 DictNumberField：按 dictType 取字典值）
  260: { browserType: 260, label: '秘密等级', multiple: false, tree: false, browse: 'dict', dictType: 'secret_level' },
  261: { browserType: 261, label: '紧急程度', multiple: false, tree: false, browse: 'dict', dictType: 'urgency' },
  262: { browserType: 262, label: '公文类型', multiple: false, tree: false, browse: 'dict', dictType: 'doc_type' },
  263: { browserType: 263, label: '主题分类', multiple: false, tree: false, browse: 'dict', dictType: 'topic_type' },
  // 发文字号（odoc，走 DictNumberField：取文号规则）
  264: { browserType: 264, label: '发文字号', multiple: false, tree: false, browse: 'number' },
  // 相关流程（按30/31/32）：候选 = 流程实例，走实例检索接口（可复用 /instance/mine 口径）
  30: { browserType: 30, label: '流程', category: 'wf', multiple: false, tree: false },
  31: { browserType: 31, label: '多流程', category: 'wf', multiple: true, tree: false },
  32: { browserType: 32, label: '归档流程', category: 'wf', multiple: false, tree: false },
  // 流程定义（发布流程）浏览按钮：33 单选 / 34 多选，数据源 listDefinitions
  33: { browserType: 33, label: '流程定义', category: 'wfDef', multiple: false, tree: false },
  34: { browserType: 34, label: '多流程定义', category: 'wfDef', multiple: true, tree: false },
  // 项目（取本地 prj_projectinfo 数据源）
  8: { browserType: 8, label: '项目', category: 'project', multiple: false, tree: false },
  // 行政区划（取系统 blade_region 数据源）
  100: { browserType: 100, label: '省份', category: 'city', multiple: false, tree: false },
  58: { browserType: 58, label: '城市', category: 'city', multiple: false, tree: false },
  102: { browserType: 102, label: '城市', category: 'city', multiple: false, tree: false },
  103: { browserType: 103, label: '区县', category: 'city', multiple: false, tree: false },
  106: { browserType: 106, label: '省市区联动', category: 'regionCascade', multiple: false, tree: true },
  // 相关文档（按参考实现 24/26）
  24: { browserType: 24, label: '文档', category: 'doc', multiple: false, tree: false },
  26: { browserType: 26, label: '多文档', category: 'doc', multiple: true, tree: false },
  // 附件（按57）
  57: { browserType: 57, label: '附件', category: 'file', multiple: true, tree: false },
  // 部署级自定义浏览框（mode_browser 数据源）
  7: { browserType: 7, label: '资产', category: 'custom', multiple: false, tree: false },
  16: { browserType: 16, label: '相关客户', category: 'custom', multiple: false, tree: false },
  25: { browserType: 25, label: '办公地点', category: 'custom', multiple: false, tree: false },
  101: { browserType: 101, label: '币种', category: 'custom', multiple: false, tree: false },
  104: { browserType: 104, label: '年份', category: 'custom', multiple: false, tree: false },
  105: { browserType: 105, label: '语言', category: 'custom', multiple: false, tree: false },
  162: { browserType: 162, label: '应聘人', category: 'custom', multiple: true, tree: false },
  164: { browserType: 164, label: '自定义浏览按钮', category: 'custom', multiple: false, tree: false },
  165: { browserType: 165, label: '人力资源条件', category: 'custom', multiple: false, tree: false },
  256: { browserType: 256, label: '自定义树形单选', category: 'custom', multiple: false, tree: true },
  257: { browserType: 257, label: '自定义树形多选', category: 'custom', multiple: true, tree: true },
};

/**
 * 【历史兜底】表单字段（**fieldhtmltype=3** 浏览按钮，权威编码见 fieldTypes.ts）的
 * 「10 类编号」→ 浏览按钮 35+ 编号映射。
 *
 * 注意：10 类编号（1人力资源 2部门 3角色 4资产 5客户 6项目 7文档 8流程 9自定义）与浏览按钮
 * 35+ 编号**不是同一空间**。按权威编码，fieldHtmlType=3 时 fieldType 本身即 35+ 编号，
 * 应优先直接命中 {@link BROWSER_TYPE_META}（见 {@link resolveBrowserMeta}）；
 * 本表仅用于兼容历史脏数据（仅前 3 项有对应实现）。
 */
const FIELD_TYPE_TO_BROWSER: Record<number, number> = {
  1: 1, // 人力资源
  2: 2, // 部门
  3: 3, // 角色
};

/** 业务字段语义 → 浏览按钮类型（操作者/指定人/指定部门/指定分部/指定角色/指定岗位） */
export const FIELD_SEMANTIC_TO_BROWSER: Record<string, number> = {
  operator: 1, // 操作者（人员）
  user: 1, // 指定人
  hrm: 1,
  dept: 2, // 指定部门
  branch: 18, // 指定分部
  role: 3, // 指定角色
  post: 4, // 指定岗位
};

/** 解析字段对应的浏览按钮元信息；无法识别时返回 undefined（调用方降级展示） */
export function resolveBrowserMeta(fieldType?: any, browType?: any): BrowserTypeMeta | undefined {
  const bt = Number(browType);
  if (bt && BROWSER_TYPE_META[bt]) return BROWSER_TYPE_META[bt];
  // 权威编码：fieldHtmlType=3 时 fieldType 本身就是浏览按钮编号（35+ 空间）→ 直接命中。
  // 这是「相关流程(30/31/32)/相关文档(24/26)/附件(57)」能被识别的关键：
  // 旧逻辑只查 10 类编号映射表，导致这些类型永远解析不出选择器（表现为字段渲染成空下拉/不可填）。
  const ft = Number(fieldType);
  if (ft && BROWSER_TYPE_META[ft]) return BROWSER_TYPE_META[ft];
  const mapped = FIELD_TYPE_TO_BROWSER[ft];
  return mapped ? BROWSER_TYPE_META[mapped] : undefined;
}

// ==================== 值工具（既有规范 数据格式：id 逗号串） ====================

/** 归一化字段值 → id 数组（兼容 逗号串 / 数组 / 数字） */
export function splitIds(value: any): string[] {
  if (value == null || value === '') return [];
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean);
  return String(value)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function joinIds(ids: string[]): string {
  return ids.filter(Boolean).join(',');
}

// ==================== 数据源（模块级缓存 + 并发去重） ====================

interface OrgData {
  /**
   * @deprecated 人员已改为懒加载（`queryUsers` 服务端分页），该字段恒为空数组
   */
  users: PersonOrgItem[];
  /**
   * @deprecated 同上；人员 id→姓名反查改走 `fetchUserNames`（/user/detail 精确查）
   */
  allUsers: PersonOrgItem[];
  depts: PersonOrgItem[];
  deptTree: any[];
  roles: PersonOrgItem[];
  posts: PersonOrgItem[];
  /** 收发文单位（odoc）扁平列表 */
  units: PersonOrgItem[];
  /** 收发文单位树（按 superiorId 聚合） */
  unitTree: any[];
  /** 收发文公共组（odoc，unit 选择器里作快捷多选） */
  groups: { id: string; name: string; unitIds: string[] }[];
  /** 各数据源加载是否失败（失败时 UI 降级提示） */
  errors: string[];
}

const cache: Partial<OrgData> = {};
let inflight: Promise<OrgData> | null = null;
/** 仅当四类数据全部成功取到（非空）才置位，避免「首次被权限拦截→永久缓存空数据」 */
let loaded = false;

const PAGE_SIZE = 1000;

/** 取「在职可选项」：逻辑删除 / 离职 / 禁用的人不参与选人。
 *  历史流转意见的名字解析用 allUsers（不过滤），避免因人员状态变化导致历史记录显示不出姓名。 */
export function filterActiveUsers(items: PersonOrgItem[]): PersonOrgItem[] {
  return items.filter((it) => {
    const raw: any = (it as any)?.raw || {};
    if (!it || it.id == null) return false;
    // 兜底过滤：逻辑删除的人（后端 @TableLogic 已默认排除，这里双重保险，防后端契约变动）
    if (raw.isDeleted === true || raw.is_deleted === 1) return false;
    // 过滤离职 / 禁用的人（blade 约定：user.status 1=正常 / 2=禁用；
    // status 缺省 undefined 视为正常、不误伤；若贵司离职/禁用码不同，改这里）
    const st = Number(raw.status);
    if (!Number.isNaN(st) && st !== 1) return false;
    return true;
  });
}

/** 单页大小（服务端分页） */
export const USER_PAGE_SIZE = 50;

/** 人员记录 → 候选项 */
function toPersonOrgItem(u: any): PersonOrgItem {
  return {
    id: String(u.id),
    name: u.realName || u.name || u.account || String(u.id),
    code: u.account || '',
    desc: [u.deptName, u.roleName].filter(Boolean).join(' · '),
    deptId: u.deptId != null ? String(u.deptId) : '',
    raw: u,
  };
}

export interface UserQuery {
  /** 关键字：按姓名（realName）或账号（account）服务端模糊匹配 */
  keyword?: string;
  /** 部门树节点 id：后端会自动展开子孙部门并匹配 CSV 多部门（见 UserServiceImpl.selectPage） */
  deptId?: string;
  current?: number;
  size?: number;
}

export interface UserPage {
  records: PersonOrgItem[];
  /** 服务端返回的总数（在职过滤在客户端做，故可能略偏大） */
  total: number;
}

/**
 * 人员候选：**服务端多字段搜索 + 服务端分页**（不再全量拉取）。
 *
 * 后端参数：
 *  · `keyword=关键字` → 一次 OR 查询姓名/账号/工号/手机/拼音字段（阶段二）
 *  · `deptId=节点id`  → UserServiceImpl 自动展开子孙 + FIND_IN_SET 匹配 CSV 多部门
 *
 * 结果按 id 去重并按匹配精度在本地排序。
 * ⚠️ 离职/禁用人员由 `filterActiveUsers` 在客户端过滤（后端未按状态过滤）。
 */
async function fetchUserList(params: Record<string, any>): Promise<{ records: any[]; total: number }> {
  const res: any = await userApi.list(params);
  // 后端可能以 HTTP 200 + code=401/500 返回错误；不能把 data:null 当成正常空结果
  if (Number(res?.code ?? 200) !== 200 || res?.success === false) {
    throw new Error(res?.msg || '查询人员失败');
  }
  const payload = pickPayload(res);
  const records: any[] = Array.isArray(payload) ? payload : payload?.records || [];
  return { records, total: Number(payload?.total ?? records.length) };
}

function rankUser(item: PersonOrgItem, kw: string): number {
  const name = (item.name || '').toLowerCase();
  const pinyin = String((item.raw as any)?.pinyin || '').toLowerCase();
  const pinyinInitial = String((item.raw as any)?.pinyinInitial || '').toLowerCase();
  if (name === kw) return 0;
  if (name.startsWith(kw)) return 1;
  if (pinyin === kw || pinyinInitial === kw) return 2;
  if (pinyin.startsWith(kw) || pinyinInitial.startsWith(kw)) return 3;
  return 4;
}

export async function queryUsers(q: UserQuery = {}): Promise<UserPage> {
  const current = q.current || 1;
  const size = q.size || USER_PAGE_SIZE;
  const kw = (q.keyword || '').trim();
  const base: Record<string, any> = { current, size };
  if (q.deptId) base.deptId = q.deptId;

  if (kw) base.keyword = kw;

  const page = await fetchUserList(base);
  const lowerKw = kw.toLowerCase();
  const records = filterActiveUsers(
    page.records
      .map(toPersonOrgItem)
      .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
      .map((item, index) => ({ item, index, rank: lowerKw ? rankUser(item, lowerKw) : 0 }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ item }) => item),
  );
  return { records, total: page.total };
}

/** id → 人员信息 的本地缓存（历史意见/已选值反查用，避免重复请求） */
const userNameCache = new Map<string, PersonOrgItem>();

/**
 * 按 id 精确查人员信息（姓名 + 部门·角色描述）。
 *
 * 后端 `/user/list` 不支持 `id` 过滤、也不支持 `ids` 批量（实测 ids 传逗号串会 500），
 * 反查走 `/user/names?ids=1,2,3`（**只需登录**，一次请求批量返回）+ 本地缓存。
 * ⚠️ 不要改用 `/user/detail`：该接口标注 `@PreAuth(HAS_ROLE_ADMIN)`，
 *    非管理员角色调用会返回 401「请求未授权」，导致审批意见里的历史处理人只能显示 id。
 * 调用方传入的 id 通常只有个位数（一条审批意见一个人、已选人多 1-5 个），开销可接受。
 */
/** 名字反查的重试退避间隔（ms）：立即 → 0.8s → 2s，覆盖 dev 环境服务抖动 */
const NAME_QUERY_RETRY_DELAYS = [0, 800, 2000];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 提取可读的错误信息：区分「缺失令牌」与「令牌失效/过期」两类 401 */
function describeQueryError(e: any): string {
  const status = e?.response?.status ?? e?.name ?? 'unknown';
  const body = e?.response?.data;
  const msg =
    (body && typeof body === 'object' ? body.msg || body.message : typeof body === 'string' ? body : '') ||
    e?.msg ||
    e?.message ||
    '';
  return `status=${status}${msg ? ` msg=${String(msg).slice(0, 60)}` : ''}`;
}

/** token 是否已过期（解析不出 exp 时返回 false，避免误判） */
function isTokenExpired(): boolean {
  const exp = getTokenExpiresAt();
  return !!exp && exp <= Date.now();
}

/** 登录态诊断快照：token 是否在、是否已过期 */
function authSnapshot(): string {
  const token = getToken();
  const exp = getTokenExpiresAt(token);
  const expired = exp ? exp <= Date.now() : null;
  return `token=${token ? '有' : '无'}过期=${expired === null ? '未知' : expired ? '已过期' : '有效'}`;
}

/** /user/list 兜底是否已成功拉过（避免每次反查都重复拉全量） */
let allUsersByListLoaded = false;

/**
 * 兜底方案：一次拉取当前租户用户（/user/list **没有** @PreAuth 限制，任何登录用户可调用），
 * 建立 id → 姓名映射。
 *
 * 适用场景：`/user/names` 尚未部署（返回 404）或不可用时，保证非管理员账号也能显示姓名。
 * 上限 1000 条，且只在兜底触发时拉一次；后端 /names 上线后不再走这里。
 */
const fetchAllUsersByList = async () => {
  if (allUsersByListLoaded) return;
  const res: any = await userApi.list({ current: 1, size: 1000 }, { skipErrorHandler: true });
  const payload = pickPayload(res);
  const records: any[] = Array.isArray(payload) ? payload : payload?.records || [];
  records.forEach((u) => {
    if (u?.id == null) return;
    const id = String(u.id);
    userNameCache.set(id, {
      id,
      name: u.realName || u.name || u.account || id,
      code: u.account || '',
      desc: [u.deptName, u.roleName].filter(Boolean).join(' · '),
      raw: u,
    });
  });
  allUsersByListLoaded = records.length > 0;
};

export async function fetchUserNames(ids: string[]): Promise<PersonOrgItem[]> {
  const unique = Array.from(new Set((ids || []).map(String).filter(Boolean)));
  // name 仍是 id 本身 = 上次失败/查无此人的兜底值，不视为「已解析」，允许重新反查自愈
  // （否则早期失败时缓存的 {id→id} 会因 SPA 重登不清内存而永久显示 id）
  const wanted = unique.filter((id) => userNameCache.get(id)?.name !== id);
  if (wanted.length === 0) {
    return unique.map((id) => userNameCache.get(id) || { id, name: id });
  }

  /** 单次请求批量取一批 id 的姓名，写入缓存；返回本批中「后端未返回」的 id */
  const fetchBatch = async (batch: string[]): Promise<string[]> => {
    // ⚠️ 用 /user/names（只需登录）而不是 /user/detail（@PreAuth(HAS_ROLE_ADMIN)）：
    //    非管理员角色调 detail 会得到 401「请求未授权」，反查全部失败只能显示 id。
    // skipErrorHandler：名字反查只是展示用，失败不应连坐清空整个会话并跳登录。
    const res: any = await userApi.names({ ids: batch.join(',') }, { skipErrorHandler: true });
    const payload = pickPayload(res);
    const list: any[] = Array.isArray(payload) ? payload : payload?.records || [];
    const found = new Set<string>();
    list.forEach((u) => {
      if (u?.id == null) return;
      const id = String(u.id);
      found.add(id);
      userNameCache.set(id, {
        id,
        name: u.realName || u.name || u.account || id,
        code: u.account || '',
        desc: [u.deptName, u.roleName].filter(Boolean).join(' · '),
        raw: u,
      });
    });
    return batch.filter((id) => !found.has(id));
  };

  /**
   * 批量容错反查（**不做 token 续期**：全局策略是「401 → 清会话 → 跳登录」，
   * 名字反查是展示类请求，用 skipErrorHandler 自行兜错即可，不连坐登出）：
   *  ① 按 0.8s / 2s 退避重试，覆盖 dev 环境 blade-system 偶发抖动；
   *  ② /user/names 返回 404（接口未部署）时立即停止重试，转 /user/list 兜底；
   *  ③ 全部失败 → 本次用 id 兜底且**不写缓存**，下次反查自动重试。
   */
  const fetchBatchWithRetry = async (batch: string[]): Promise<void> => {
    let lastErr: any;
    let notDeployed = false;
    for (let i = 0; i < NAME_QUERY_RETRY_DELAYS.length; i += 1) {
      if (NAME_QUERY_RETRY_DELAYS[i] > 0) await sleep(NAME_QUERY_RETRY_DELAYS[i]);
      try {
        await fetchBatch(batch);
        return;
      } catch (e) {
        lastErr = e;
        // 404 = /user/names 接口尚未部署（blade-system 未重启），重试无意义，直接走兜底
        if ((e as any)?.response?.status === 404) {
          notDeployed = true;
          break;
        }
      }
    }

    if (notDeployed) {
      console.warn(
        '[personOrg] /user/names 接口未生效（404），已自动改用 /user/list 反查姓名；' +
          '重启 blade-system 后会自动切回 /user/names（一次请求，N 个 id）',
      );
    } else {
      const tokenExpired = isTokenExpired();
      console.error('[personOrg] 用户姓名反查失败，本次用 id 兜底（下次反查会自动重试）', {
        本批id: batch,
        最后一次错误: describeQueryError(lastErr),
        判定: tokenExpired
          ? 'token 已过期 → 登录态失效，请重新登录'
          : 'token 仍有效 → 疑似后端权限不足（@PreAuth 角色不匹配），重新登录也解决不了',
        登录态: authSnapshot(),
      });
    }

    // 兜底：/names 不可用（如后端未重启部署该接口）时，改用无角色限制的 /user/list 建映射，
    // 这样非管理员账号也能显示姓名，而不是停在 id。
    try {
      await fetchAllUsersByList();
    } catch (e) {
      console.warn('[personOrg] /user/list 兜底拉取用户失败，姓名仍以 id 展示:', describeQueryError(e));
    }
  };

  // 分片（每片 50 个 id）避免 URL 过长；一次流程通常只有个位数 id
  const BATCH_SIZE = 50;
  const batches: string[][] = [];
  for (let i = 0; i < wanted.length; i += BATCH_SIZE) {
    batches.push(wanted.slice(i, i + BATCH_SIZE));
  }
  await Promise.all(batches.map((batch) => fetchBatchWithRetry(batch)));

  return unique.map((id) => userNameCache.get(id) || { id, name: id });
}

/** 部门树 → 扁平列表（含完整树结构用于分类树） */
function normalizeDeptTree(list: any[]): { flat: PersonOrgItem[]; tree: any[] } {
  const flat: PersonOrgItem[] = [];
  const conv = (arr: any[]): any[] =>
    (arr || []).map((d) => {
      const id = d?.id != null ? String(d.id) : '';
      const name = d?.deptName || d?.title || d?.name || id;
      if (id) flat.push({ id, name, code: d?.deptCode || d?.code || '', desc: d?.fullName || '', raw: d });
      const children = Array.isArray(d?.children) && d.children.length ? conv(d.children) : undefined;
      return { key: id, title: name, children, raw: d };
    });
  return { flat, tree: conv(list || []) };
}

/** 收发文单位扁平列表 → 树（按 superiorId 聚合，含完整树结构用于分类树） */
function normalizeUnitTree(list: any[]): { flat: PersonOrgItem[]; tree: any[] } {
  const flat: PersonOrgItem[] = (list || [])
    .filter((u) => u && u.id != null)
    .map((u) => ({
      id: String(u.id),
      name: u.unitName || String(u.id),
      code: u.unitCode || '',
      desc: u.companyType === 1 ? '外部单位' : '内部单位',
      raw: u,
    }));
  const byId = new Map<string, any>();
  flat.forEach((i) => {
    byId.set(i.id, { key: i.id, title: i.name, raw: i.raw, children: [] as any[] });
  });
  const roots: any[] = [];
  flat.forEach((i) => {
    const node = byId.get(i.id);
    if (!node) return;
    const sup = i.raw?.superiorId != null && i.raw?.superiorId !== '' ? String(i.raw.superiorId) : '';
    if (sup && byId.has(sup)) {
      byId.get(sup)?.children.push(node);
    } else {
      roots.push(node);
    }
  });
  // 清理空 children，避免无意义展开箭头
  const prune = (nodes: any[]) =>
    nodes.forEach((n) => {
      if (!n.children.length) delete n.children;
      else prune(n.children);
    });
  prune(roots);
  return { flat, tree: roots };
}

async function fetchAll(): Promise<OrgData> {
  const errors: string[] = [];
  // ⚠️ 人员**不再全量预取**：原实现最多 10 页 × 1000 人串行拉全量（万人时首屏极慢）。
  //    现改为按需分页查询 `queryUsers()`（服务端搜索 + 服务端分页 + 服务端部门树过滤）。
  //    部门/角色/岗位数量级小（几十~几百），保持一次性全量。
  const [deptR, roleR, postR, unitR, groupR] = await Promise.allSettled([
    deptApi.tree({}).then((r: any) => extractList(r)),
    roleApi.list({}).then((r: any) => extractList(r)),
    postApi.list({}).then((r: any) => extractList(r)),
    odocReceiveUnitApi.list().then((r: any) => extractList(r)),
    odocReceiveGroupApi.list().then((r: any) => extractList(r)),
  ]);

  let depts: PersonOrgItem[] = [];
  let deptTree: any[] = [];
  if (deptR.status === 'fulfilled') {
    const norm = normalizeDeptTree(deptR.value as any[]);
    depts = norm.flat;
    deptTree = norm.tree;
  } else {
    errors.push('部门数据加载失败');
    console.warn('[personOrg] 部门数据加载失败:', deptR.reason);
  }

  let roles: PersonOrgItem[] = [];
  if (roleR.status === 'fulfilled') {
    roles = ((roleR.value as any[]) || [])
      .filter((r) => r && r.id != null)
      .map((r) => ({
        id: String(r.id),
        name: r.roleName || r.roleAlias || String(r.id),
        code: r.roleAlias || '',
        desc: r.remark || '',
        raw: r,
      }));
  } else {
    errors.push('角色数据加载失败');
    console.warn('[personOrg] 角色数据加载失败:', roleR.reason);
  }

  let posts: PersonOrgItem[] = [];
  if (postR.status === 'fulfilled') {
    posts = ((postR.value as any[]) || [])
      .filter((p) => p && p.id != null)
      .map((p) => ({
        id: String(p.id),
        name: p.postName || p.name || p.postCode || String(p.id),
        code: p.postCode || p.code || '',
        desc: p.remark || '',
        raw: p,
      }));
  } else {
    errors.push('岗位数据加载失败');
    console.warn('[personOrg] 岗位数据加载失败:', postR.reason);
  }

  // 收发文单位（odoc 公文）：扁平 + 树；失败不影响其它类别（不计入 errors）
  let units: PersonOrgItem[] = [];
  let unitTree: any[] = [];
  if (unitR.status === 'fulfilled') {
    const norm = normalizeUnitTree(unitR.value as any[]);
    units = norm.flat;
    unitTree = norm.tree;
  } else {
    console.warn('[personOrg] 收发文单位数据加载失败:', unitR.reason);
  }

  // 收发文公共组（odoc）：失败不影响其它类别（不计入 errors）
  let groups: { id: string; name: string; unitIds: string[] }[] = [];
  if (groupR.status === 'fulfilled') {
    groups = ((groupR.value as any[]) || [])
      .filter((g) => g && g.id != null)
      .map((g) => ({
        id: String(g.id),
        name: g.groupName || String(g.id),
        unitIds:
          typeof g.unitIds === 'string'
            ? g.unitIds.split(',').map((s: string) => s.trim()).filter(Boolean)
            : Array.isArray(g.unitIds)
              ? g.unitIds.map((x: any) => String(x))
              : [],
      }));
  } else {
    console.warn('[personOrg] 收发文公共组数据加载失败:', groupR.reason);
  }

  // 人员改为懒加载（queryUsers），此处只缓存组织类数据
  Object.assign(cache, {
    users: [],
    allUsers: [],
    depts,
    deptTree,
    roles,
    posts,
    units,
    unitTree,
    groups,
    errors,
  } satisfies OrgData);
  // 部门/角色/岗位全部非空才标记已加载，否则下次打开重新拉取（不把失败缓存成空）
  if (depts.length && roles.length && posts.length) {
    loaded = true;
  }
  return cache as OrgData;
}

/**
 * 加载（或取缓存）组织类数据：部门树 / 角色 / 岗位。
 *
 * ⚠️ **不再包含人员**：人员为懒加载（`queryUsers` 服务端分页搜索），
 *    `data.users` 恒为空数组，人员候选请直接调用 `queryUsers()`。
 */
export function loadPersonOrgData(): Promise<OrgData> {
  if (loaded && cache.depts && cache.roles && cache.posts) {
    return Promise.resolve(cache as OrgData);
  }
  if (!inflight) {
    inflight = fetchAll().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** 清空缓存（如后台新增了用户/部门后可调用刷新） */
export function clearPersonOrgCache() {
  (Object.keys(cache) as (keyof OrgData)[]).forEach((k) => delete cache[k]);
  userNameCache.clear();
  allUsersByListLoaded = false;
  loaded = false;
}

// ==================== 收发文单位「按密级过滤」 ====================

/**
 * 给定公文密级名（公开/秘密/机密/绝密），返回「允许收发的收文单位 id 集合」（字符串数组）。
 *
 * 后端 {@code WfOdocSecretRuleServiceImpl.allowedUnitIds} 已按 wf_odoc_secret_rule
 * （单位规则 / 公共组规则从严）算出允许集合；此处仅做前端缓存 + 容错（失败返回 null=不过滤）。
 *
 * ⚠️ 密级名必须与后端 {@code OdocSecretLevel.levelOf} 按，否则后端返回全部（不限制）。
 */
const allowedUnitIdsCache: Record<string, string[]> = {};

export async function fetchAllowedUnitIds(secretLevel?: string): Promise<string[] | null> {
  if (!secretLevel) return null;
  if (allowedUnitIdsCache[secretLevel]) return allowedUnitIdsCache[secretLevel];
  try {
    const res: any = await odocSecretRuleApi.allowedUnits(secretLevel);
    const ids = (pickPayload(res) || []) as number[];
    const strIds = ids.map((x) => String(x));
    allowedUnitIdsCache[secretLevel] = strIds;
    return strIds;
  } catch {
    // 接口不可用（如 blade-workflow 未重启）→ 不限制，避免把选单位卡死
    return null;
  }
}

/** 按类别取候选列表 */
export function itemsOfCategory(data: OrgData, category: PersonOrgCategory): PersonOrgItem[] {
  switch (category) {
    case 'hrm':
      // 人员已懒加载（queryUsers 服务端分页），此处不再提供全量候选
      return data.users;
    case 'dept':
      return data.depts;
    case 'branch':
      // 分部 = 部门树根节点
      return data.depts.filter((d) => {
        const parentId = d.raw?.parentId;
        return parentId == null || parentId === '0' || parentId === 0;
      });
    case 'role':
      return data.roles;
    case 'post':
      return data.posts;
    case 'unit':
      return data.units;
    default:
      return [];
  }
}

/** 取某部门的全部子孙部门 id（含自身），用于「含下级」过滤 */
export function collectDeptIds(tree: any[], rootId: string, acc: Set<string> = new Set()): Set<string> {
  const walk = (nodes: any[]) => {
    (nodes || []).forEach((n) => {
      if (String(n.key) === rootId) {
        const gather = (x: any) => {
          acc.add(String(x.key));
          (x.children || []).forEach(gather);
        };
        gather(n);
      } else if (n.children?.length) {
        walk(n.children);
      }
    });
  };
  walk(tree);
  if (!acc.size && rootId) acc.add(rootId);
  return acc;
}

/**
 * 解析 id → 显示名（用于字段回显 / 只读展示）
 *
 * 人员（hrm）走 `fetchUserNames`（/user/detail 精确查 + 本地缓存），不再依赖全量人员；
 * 部门/分部/角色/岗位数量级小，仍走内存字典。
 */
export async function resolveItemNames(
  category: PersonOrgCategory,
  ids: string[],
): Promise<{ id: string; name: string }[]> {
  if (!ids.length) return [];
  // 相关流程（30/31/32）：id → 流程实例标题
  if (category === 'wf') {
    try {
      return await resolveInstanceNames(ids);
    } catch {
      return ids.map((id) => ({ id, name: id }));
    }
  }
  // 相关文档（24/26）：id → 公文正文标题
  if (category === 'doc') {
    try {
      return await resolveDocNames(ids);
    } catch {
      return ids.map((id) => ({ id, name: id }));
    }
  }
  // 附件（57）：暂按 id 回显（附件语义为「上传」，名称随上传时写入）
  if (category === 'file') {
    return ids.map((id) => ({ id, name: id }));
  }
  if (category === 'hrm') {
    try {
      return await fetchUserNames(ids);
    } catch {
      return ids.map((id) => ({ id, name: id }));
    }
  }
  try {
    const data = await loadPersonOrgData();
    const list = itemsOfCategory(data, category);
    const map = new Map(list.map((i) => [i.id, i.name]));
    return ids.map((id) => ({ id, name: map.get(id) || id }));
  } catch {
    return ids.map((id) => ({ id, name: id }));
  }
}
