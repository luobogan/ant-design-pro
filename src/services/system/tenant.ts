import { request } from '@umijs/max';
import { stringify } from 'qs';

// =====================租户===========================

// 获取租户列表
export async function list(params: any) {
  return request(`/api/blade-system/tenant/list?${stringify(params)}`);
}

// 获取租户选择列表
export async function select(params: any = {}) {
  return request(`/api/blade-system/tenant/select?${stringify(params)}`);
}

// 提交租户信息
export async function submit(params: any) {
  return request('/api/blade-system/tenant/submit', {
    method: 'POST',
    data: params,
  });
}

// 获取租户详情
export async function detail(params: any) {
  return request(`/api/blade-system/tenant/detail?${stringify(params)}`);
}

// 删除租户
export async function remove(params: any) {
  const ids = Array.isArray(params.ids) ? params.ids.join(',') : params.ids;
  return request(`/api/blade-system/tenant/remove?ids=${ids}`, {
    method: 'POST',
  });
}

// 获取租户信息
export async function info(params: any) {
  return request(`/api/blade-system/tenant/info?${stringify(params)}`);
}

// 检查是否为超级管理员
export async function isSuperAdmin() {
  return request('/api/blade-system/tenant/is-super-admin');
}

// 获取产品包列表
export async function packageSelect() {
  return request('/api/blade-system/tenant/package-select');
}

// 为租户分配产品包
export async function assignPackage(tenantId: string, packageId: number) {
  return request(`/api/blade-system/tenant/assign-package?tenantId=${tenantId}&packageId=${packageId}`, {
    method: 'POST',
  });
}

// 诊断租户权限配置
export async function diagnose(tenantId: string) {
  return request(`/api/blade-system/tenant/diagnose?tenantId=${tenantId}`);
}

// 一键修复租户权限
export async function autoFix(tenantId: string) {
  return request(`/api/blade-system/tenant/auto-fix?tenantId=${tenantId}`, {
    method: 'POST',
  });
}

// =====================产品包管理===========================

export const tenantPackageApi = {
  // 获取产品包列表
  list: (params: any) => request(`/api/blade-system/tenant-package/list?${stringify(params)}`),
  
  // 获取产品包详情
  detail: (id: string | number) => request(`/api/blade-system/tenant-package/detail?id=${id}`),
  
 
 // 新增产品包
  submit: (params: any) => request('/api/blade-system/tenant-package/submit', {
    method: 'POST',
    data: params,
  }),
  
  // 更新产品包
  update: (params: any) => request('/api/blade-system/tenant-package/update', {
    method: 'POST',
    data: params,
  }),
  
  // 删除产品包
  remove: (id: string | number) => request('/api/blade-system/tenant-package/remove', {
    method: 'POST',
    params: { id },
  }),
  
  // 获取菜单权限分配树
  menuGrantTree: () => request('/api/blade-system/tenant-package/menu-grant-tree'),
  
  // 获取产品包已分配的菜单权限
  packageMenuKeys: (packageId: string | number) => request(`/api/blade-system/tenant-package/package-menu-keys?packageId=${packageId}`),

  // 获取产品包关联的菜单树（预览用）
  packageMenuTree: (packageId: string | number) => request(`/api/blade-system/tenant-package/package-menu-tree?packageId=${packageId}`),
  
  // 为产品包分配菜单权限
  // packageId/menuIds 为雪花 bigint，统一用 string 传递，避免前端 Number() 精度丢失
  grantMenu: (packageId: string | number, menuIds: string[]) => request(`/api/blade-system/tenant-package/grant-menu?packageId=${packageId}`, {
    method: 'POST',
    data: { menuIds },
  }),
};
// =====================租户级功能配置（T3-4）=====================

/** 读取租户功能配置（登录页也走 public-value，此处用于管理端） */
export async function getFeatureValue(key: string, tenantId?: string, defaultValue?: string) {
  return request(`/api/blade-system/blade-tenant-feature/value?key=${encodeURIComponent(key)}&tenantId=${encodeURIComponent(tenantId || '')}&defaultValue=${encodeURIComponent(defaultValue || '')}`);
}

/** 设置租户功能配置（版本+1 + 审计，需管理员） */
export async function setFeatureValue(key: string, value: string, tenantId?: string, grayRatio?: number) {
  const q = new URLSearchParams({ key, value });
  if (tenantId) q.append('tenantId', tenantId);
  if (grayRatio !== undefined) q.append('grayRatio', String(grayRatio));
  return request(`/api/blade-system/blade-tenant-feature/value?${q.toString()}`, {
    method: 'POST',
  });
}
