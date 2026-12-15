/**
 * Token 和权限管理工具
 * 适配 Umi 4 + ant-design-pro 6.x
 * 集成 Sword 项目的完整权限管理功能
 */

const TOKEN_KEY = 'sword-token';
const ACCESS_TOKEN_KEY = 'sword-access-token';
const REFRESH_TOKEN_KEY = 'sword-refresh-token';
const AUTHORITY_KEY = 'sword-authority';
const USER_INFO_KEY = 'sword-user-info';
const CLIENT_TOKEN_KEY = 'sword-client-token';
const ROUTES_KEY = 'sword-routes';
const BUTTONS_KEY = 'sword-buttons';
const CAPTCHA_KEY_KEY = 'sword-captcha-key';

/**
 * 获取登录 Token
 */
export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/**
 * 设置登录 Token
 */
export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

/**
 * 获取 Access Token
 */
export function getAccessToken(): string | null {
  return localStorage.getItem(ACCESS_TOKEN_KEY);
}

/**
 * 设置 Access Token
 */
export function setAccessToken(token: string): void {
  localStorage.setItem(ACCESS_TOKEN_KEY, token);
}

/**
 * 获取 Refresh Token（用于 401 时静默续期）
 */
export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

/**
 * 设置 Refresh Token
 */
export function setRefreshToken(token: string): void {
  localStorage.setItem(REFRESH_TOKEN_KEY, token);
}

/**
 * 获取客户端 Token
 */
export function getClientToken(): string | null {
  return localStorage.getItem(CLIENT_TOKEN_KEY);
}

/**
 * 设置客户端 Token
 */
export function setClientToken(token: string): void {
  localStorage.setItem(CLIENT_TOKEN_KEY, token);
}

/**
 * 获取用户信息
 */
export function getUserInfo<T = Record<string, any>>(): T | null {
  const userInfoStr = localStorage.getItem(USER_INFO_KEY);
  if (!userInfoStr) return null;
  try {
    return JSON.parse(userInfoStr);
  } catch {
    return null;
  }
}

/**
 * 获取当前租户ID
 */
export function getTenantId(): string | null {
  const userInfo = getUserInfo();
  return userInfo?.tenantId || null;
}

/**
 * 设置用户信息
 */
export function setUserInfo<T = Record<string, any>>(userInfo: T): void {
  localStorage.setItem(USER_INFO_KEY, JSON.stringify(userInfo));
}

/**
 * 获取路由权限
 */
export function getRoutes(): any[] {
  const routesStr = localStorage.getItem(ROUTES_KEY);
  if (!routesStr) return [];
  try {
    return JSON.parse(routesStr);
  } catch {
    return [];
  }
}

/**
 * 设置路由权限
 */
export function setRoutes(routes: any[]): void {
  localStorage.removeItem(ROUTES_KEY);
  localStorage.setItem(ROUTES_KEY, JSON.stringify(routes));
}

/**
 * 获取按钮权限
 */
export function getButtons(): any[] {
  const buttonsStr = localStorage.getItem(BUTTONS_KEY);
  if (!buttonsStr) return [];
  try {
    return JSON.parse(buttonsStr);
  } catch {
    return [];
  }
}

/**
 * 获取指定代码的按钮权限（支持递归查找嵌套菜单）
 */
export function getButton(code: string): any[] {
  const buttons = getButtons();

  // 递归查找匹配的菜单项
  const findItem = (list: any[], targetCode: string): any => {
    for (const item of list) {
      if (item.code === targetCode) return item;
      if (item.children?.length) {
        const found = findItem(item.children, targetCode);
        if (found) return found;
      }
    }
    return null;
  };

  const item = findItem(buttons, code);
  if (!item) return [];
  return item.children || item.buttons || [];
}

/**
 * 读取 JWT payload（不校验签名，仅取 exp 等信息）；解析失败返回 null。
 * 用于「临期提前续期」，避免请求发出后才401。
 */
export function getTokenExpiresAt(token?: string | null): number | null {
  const raw = token ?? getToken();
  if (!raw) return null;
  // 去掉可能存在的 "bearer " 前缀
  const jwt = raw.replace(/^\s*(bearer|crypto)\s+/i, '');
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json =
      typeof atob === 'function'
        ? decodeURIComponent(
            Array.from(atob(base64))
              .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
              .join(''),
          )
        : '';
    const payload = JSON.parse(json);
    return typeof payload?.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * 检查是否有指定按钮权限
 */
export function hasButton(buttons: any[], code: string): boolean {
  return buttons.filter((button: any) => button.code === code).length > 0;
}

const MODEL_VIEW_CODE = /^formdata_view_\d+(?:_scheme_\d+)?$/;
const MODEL_AAE_CODE = /^formdata_aae_\d+(?:_scheme_\d+)?$/;

export const MODEL_MENU_TAG = '建模生成';
export const MODEL_MENU_MANAGE_TIP =
  '建模生成的菜单由表单建模维护，不能在菜单管理中编辑或删除';
export const MODEL_MENU_SCOPE_TIP =
  '建模生成的菜单由表单建模维护，不能在此配置数据权限';

export function isModelViewMenuCode(code?: unknown): boolean {
  return MODEL_VIEW_CODE.test(String(code ?? '').trim());
}

export function isModelAaeMenuCode(code?: unknown): boolean {
  return MODEL_AAE_CODE.test(String(code ?? '').trim());
}

export function isModelMenuCode(code?: unknown): boolean {
  return isModelViewMenuCode(code) || isModelAaeMenuCode(code);
}

export function isModelMenu(
  item?: { code?: unknown; modelMenu?: boolean } | null,
): boolean {
  return Boolean(item?.modelMenu) || isModelMenuCode(item?.code);
}

/**
 * 设置按钮权限
 */
export function setButtons(buttons: any[]): void {
  localStorage.removeItem(BUTTONS_KEY);
  localStorage.setItem(BUTTONS_KEY, JSON.stringify(buttons));
}

/**
 * 获取验证码 Key
 */
export function getCaptchaKey(): string | null {
  return localStorage.getItem(CAPTCHA_KEY_KEY);
}

/**
 * 设置验证码 Key
 */
export function setCaptchaKey(key: string): void {
  localStorage.removeItem(CAPTCHA_KEY_KEY);
  localStorage.setItem(CAPTCHA_KEY_KEY, key);
}

/**
 * 仅清除菜单/按钮权限缓存（菜单启用状态变更后调用，下次刷新会重新拉取）
 */
export function clearMenuAuthorityCache(): void {
  localStorage.removeItem(ROUTES_KEY);
  localStorage.removeItem(BUTTONS_KEY);
}

/**
 * 清除所有登录信息
 */
export function clearAuthority(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(AUTHORITY_KEY);
  localStorage.removeItem(USER_INFO_KEY);
  localStorage.removeItem(CLIENT_TOKEN_KEY);
  localStorage.removeItem(ROUTES_KEY);
  localStorage.removeItem(BUTTONS_KEY);
  localStorage.removeItem(CAPTCHA_KEY_KEY);
}

/**
 * 清除所有登录信息（别名）
 */
export function removeAll(): void {
  clearAuthority();
}

/**
 * 检查是否已登录（根据 Token）
 *
 * 权限判定请用官方 access 方案：useAccess() / src/access.ts
 */
export function isLogin(): boolean {
  return !!getToken();
}
