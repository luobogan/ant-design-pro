import { LinkOutlined, SettingOutlined, UserOutlined, ToolOutlined, ApiOutlined, DashboardOutlined, DesktopOutlined, TeamOutlined, FileTextOutlined, DatabaseOutlined } from '@ant-design/icons';
import * as icons from '@ant-design/icons';
import type { Settings as LayoutSettings, MenuDataItem } from '@ant-design/pro-components';
import { SettingDrawer } from '@ant-design/pro-components';
import type { RequestConfig, RunTimeLayoutConfig } from '@umijs/max';
import { history, Link, Navigate, request as httpRequest } from '@umijs/max';
import {
  message,
  Spin,
  Button,
  Space,
  ConfigProvider,
  App as AntApp,
  theme as antdTheme,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import React from 'react';
import { stringify } from 'qs';
import { setupMobileTableLabels } from '@/utils/mobileTable';
// Initialize dayjs plugins globally
dayjs.extend(relativeTime);
import {
  AvatarDropdown,
  DocLink,
  ErrorBoundary,
  Footer,
  LangDropdown,
  OfflineBanner,
  VersionDropdown,
} from '@/components';
import FloatingMessageBox from '@/components/FloatingMessageBox';
import MessageBell from '@/components/MessageBell';
import AiAssistantEntry from '@/components/AiAssistant';
import TopNavMenu from '@/components/TopNavMenu';
import PortalAppLauncher from '@/pages/Portal/components/PortalAppLauncher';
import { currentUser as queryCurrentUser } from '@/services/ant-design-pro/api';
import defaultSettings from '../config/defaultSettings';
import { errorConfig, getSavedFormData } from '@/requestErrorConfig';
import { dynamicRoutes, dynamicButtons } from '@/services/system/menu';
import {
  getToken,
  setButtons,
  getButtons,
  getRoutes,
  isModelViewMenuCode,
  isModelAaeMenuCode,
} from '@/utils/authority';
import Func from '@/utils/Func';
import { formatRoutes, pickPayload } from '@/utils/utils';

dayjs.extend(relativeTime);

const isDev = process.env.NODE_ENV === 'development';
const isDevOrTest = isDev || process.env.CI;
const loginPath = '/user/login';

/**
 * 跳登录页并**保留来源地址**（?redirect=...），登录后才能回到原页面。
 * 已有 redirect 参数时原样保留，避免二次编码。
 */
const pushToLoginWithRedirect = () => {
  const { pathname, search } = window.location;
  if (pathname === loginPath) {
    history.push(loginPath + search);
    return;
  }
  const existing = new URLSearchParams(search).get('redirect');
  const nextSearch = existing
    ? search
    : `?redirect=${encodeURIComponent(`${pathname}${search}`)}`;
  history.push(`${loginPath}${nextSearch}`);
};

interface MenuItem {
  url: string;
  menuName: string;
  icon: string;
  menuID: number | string;
  page?: string;
  children?: MenuItem[];
  category?: number;
  isComponent?: number;
  /** 打开方式：1=默认；2=「独立页」（按钮型组件页顶层挂载，不套 ProLayout 外壳；侧边栏菜单项则新标签打开） */
  isOpen?: number;
  path?: string;
  name?: string;
  id?: number | string;
}
interface RouteItem {
  path?: string;
  name?: string;
  icon?: string;
  id?: number | string;
  parentId?: number | string;
  element?: React.ReactNode;
  children?: RouteItem[];
  /**
   * 路由级国际化开关。
   *
   * <p>菜单名来自 blade_menu（数据库里就是最终展示的中文名），若不显式关掉，
   * ProLayout 会把菜单名当成 intl key（顶层为 menu.<菜单名>）去查 locale，
   * 而 locale 文件没有这些 key，控制台会刷 "Missing message: menu.xxx" 告警
   * （且每加一个菜单就多一条）。置 false 后 transformRoute 直接用 name，
   * 不再走 intl 查找。</p>
   */
  locale?: boolean;
}

let extraRoutes: any[] = [];
// 「独立页」收集（按钮型组件页且 is_open=2）：由 loopMenuItem 收集，patchClientRoutes 挂到「顶层」，
// 不套 ProLayout/左侧菜单外壳（等价 config/routes.ts 里 layout:false 的静态独立页）。
let standaloneRoutes: any[] = [];


export function patchClientRoutes({ routes }: { routes: any }) {
  const routerIndex = routes.findIndex((item: RouteItem) => item.path === '/');
  const parentId = routes[routerIndex].id;
  if (extraRoutes?.length > 0) {
    // 只初始化一次，避免重复挂载
    if (!routes[routerIndex].children) {
      routes[routerIndex].children = [];
    }
    const x = loopMenuItem(extraRoutes, parentId);
    // 只挂载到 children，不要同时 push 到 routes 和 children（会导致 key 重复）
    const existingPaths = new Set(routes[routerIndex].children.map((r: any) => r.path));
    x.forEach((r: any) => {
      if (!existingPaths.has(r.path)) {
        routes[routerIndex].children.push(r);
      }
    });
    // 独立页：挂到顶层（顶层路由不被布局插件包裹 → 无 ProLayout/左侧菜单）。
    // 已有同名顶层路由（如静态注册的 ExcelPreviewPage）则跳过，避免把静态独立页顶掉。
    const topLevelPaths = new Set(routes.map((r: any) => String(r?.path)));
    standaloneRoutes.forEach((r: any) => {
      if (!topLevelPaths.has(String(r.path))) {
        routes.push(r);
        topLevelPaths.add(String(r.path));
      }
    });
    const mounted: string[] = routes[routerIndex].children.map((r: any) => String(r?.path));
    console.log('patchClientRoutes: 已挂载动态路由', mounted.length);
    // 诊断用：打印全部已注册路由路径，便于确认目标页（如 /formmode/workflowdesign）是否注册
    console.log('patchClientRoutes: 路由清单 =', mounted);
    // 诊断用：组件懒加载失败会回退到 404 页，这里明确打出失败原因
    console.log(
      'patchClientRoutes: /formmode/workflowdesign 是否注册 =',
      mounted.includes('/formmode/workflowdesign'),
    );
  }
}

const toPascalCase = (str: string): string => {
  if (!str) return '';

  // 定义常见的单词列表，用于智能分割
  // ⚠️ 收录原则：只收「磁盘目录/文件名里真实出现、且小写化后无法还原」的复合词。
  // 缺词会导致复合词目录推导错误（tenantpackage → Tenantpackage ✗ → TenantPackage ✓），
  // 此时优先补词典，而不是在 PAGE_DIR_ALIAS 打补丁。
  const commonWords = ['Form', 'Mode', 'Manage', 'Data', 'View', 'Field', 'Edit', 'Add', 'List', 'Detail', 'System', 'Mall', 'Product', 'Category', 'User', 'Role', 'Menu', 'Exception', 'Table', 'Design', 'Tenant', 'Package', 'Preview', 'Page', 'Portal', 'Lib', 'Template', 'Search', 'Element', 'Register', 'Synergy', 'Engine', 'Config', 'Exchange', 'Center', 'Tree'];

  let result = str.toLowerCase();

  // 尝试匹配常见单词并确保它们的首字母大写
  commonWords.forEach(word => {
    const lowercaseWord = word.toLowerCase();
    // 匹配小写形式并替换为大写形式
    result = result.replace(new RegExp(lowercaseWord, 'g'), word);
  });

  // 确保第一个字符大写
  return result.charAt(0).toUpperCase() + result.slice(1);
};

/**
 * 少数目录名无法从菜单 path 推导出来（复合词的内部大写推不出来），在此显式登记。
 * key 为「模块/目录」的小写且忽略连字符形式，value 为磁盘上的真实目录名。
 */
/**
 * 目录名兜底表（当前为空——刻意保持为空）。
 *
 * 复合词目录优先靠 toPascalCase 的 commonWords 分词还原
 * （workflowdesign→WorkflowDesign、exceldesign→ExcelDesign、formmanage→FormManage、
 * fieldmanage→FieldManage、tabledesign→TableDesign、tenantpackage→TenantPackage）；
 * 组件文件名走「原始 path 末段」候选（ExcelPreviewPage / ExcelDesign 直接命中）。
 * 二者结合已覆盖全部现有菜单，故无需在此登记任何条目。
 *
 * 若将来新增目录名含词典外的复合词（如 Preview/Page 之类），应**优先补 commonWords**，
 * 只有在补词典会误伤其它路径时才登记到此表。
 */
const PAGE_DIR_ALIAS: Record<string, string> = {
  // 公文管理：菜单 path=/odoc/docTypeChange，磁盘目录 DocTypeChange。
  // doctypechange 里的 Doc/Type/Change 均不在 commonWords（补词典会误伤其它含
  // type/doc 子串的路径，如 odoctype、xxtype），故按上方约定登记别名。
  'odoc/doctypechange': 'DocTypeChange',
  // 公文基础数据维护页：菜单末段（dict/opinion/receive-unit/receive-group/number/
  // secret-rule）经 toPascalCase 推不出磁盘上的「XxxManage」目录，统一在此登记。
  // 注意 normalizeDirKey 会去掉 [-_]，故 kebab 路径的 key 写成去连字符形式。
  'odoc/dict': 'DictManage',
  'odoc/opinion': 'OpinionManage',
  'odoc/receiveunit': 'ReceiveUnitManage',
  'odoc/receivegroup': 'ReceiveGroupManage',
  'odoc/number': 'NumberManage',
  'odoc/numberreserved': 'NumberReservedManage',
  'odoc/numbermaintenance': 'NumberMaintenance',
  'odoc/secretrule': 'SecretRuleManage',
  // 门户「菜单样式库」：菜单 path=/portal/menustylelib，磁盘目录 MenuStyleLib。
  // style 不在 commonWords，toPascalCase 会推成 MenustyleLib（Windows 大小写不敏感能裸跑，
  // Linux 构建会解析失败），故按上方约定登记别名。
  'portal/menustylelib': 'MenuStyleLib',
};

const normalizeDirKey = (p: string): string => p.toLowerCase().replace(/[-_]/g, '');

/**
 * 生成页面组件的加载器候选（大小写兜底）。
 *
 * ⚠️ 必须保持「带静态前缀的模板字符串」写法：utoo/turbopack 只能从模板字符串
 * 里推断出动态 import 的目录上下文。若先把路径拼进数组再 `import(arr[i])`，
 * 打包器推断不出前缀，会导致**所有**动态页面组件都加载失败（2026-10-05 踩坑）。
 *
 * 候选顺序：别名登记的真实目录 → 嵌套目录（3 段以上路径）→ Pascal 推导值 → 原始路径分段（大小写不同）。
 * 典型场景：菜单 /system/topmenu 推导出 TopMenu，磁盘目录却是 Topmenu。
 *
 * @param midDirs 路径中间段（3 段以上时 = 第 2..n-1 段）。按「模块/中间目录/页面」嵌套约定
 *   解析组件：/workflow/create/start → ./pages/Workflow/Create/Start.tsx（与按钮组件页
 *   ./pages/{Module}/{Page}/{Component}.tsx 口径一致）。
 */
const buildComponentLoaders = (
  module: string,
  page: string,
  rawPage: string,
  midDirs: string[] = [],
): Array<() => Promise<any>> => {
  const loaders: Array<() => Promise<any>> = [];
  const aliasDir = PAGE_DIR_ALIAS[normalizeDirKey(`${module}/${page}`)];
  if (aliasDir) {
    loaders.push(() => import(`./pages/${module}/${aliasDir}/${aliasDir}.tsx`));
    loaders.push(() => import(`./pages/${module}/${aliasDir}/index.tsx`));
  }
  midDirs.forEach((dir) => {
    if (!dir) return;
    const dirPascal = PAGE_DIR_ALIAS[normalizeDirKey(`${module}/${dir}`)] || toPascalCase(dir);
    // 原始末段优先（ExcelPreviewPage 这类 PascalCase 磁盘文件名）：toPascalCase 可能把
    // preview 错误拆成 pre+View → ExcelpreViewPage，先试原始形态可直接命中，避免前几个
    // 候选必败产生噪声日志，也确保一定能加载到真实文件。
    if (rawPage && rawPage !== page) {
      loaders.push(() => import(`./pages/${module}/${dirPascal}/${rawPage}.tsx`));
      loaders.push(() => import(`./pages/${module}/${dirPascal}/${rawPage}/index.tsx`));
    }
    loaders.push(() => import(`./pages/${module}/${dirPascal}/${page}.tsx`));
    loaders.push(() => import(`./pages/${module}/${dirPascal}/${page}/index.tsx`));
    // 「新增/编辑合并页」约定（非历史遗留）：
    //   末段 aae = Add And Edit，即新增与编辑共用的同一个表单页，
    //   磁盘文件名 = {页面目录名}Aae.tsx → ProductAae.tsx / FormManageAae.tsx / DeptAae.tsx；
    //   末段 add = 纯新增页 → ProductAdd.tsx。
    // 目录内并不存在 Aae.tsx / Add.tsx，故此候选是这类页面的唯一命中路径。
    // 新增页面时请沿用此约定：XxxAae.tsx = 新增+编辑复用，XxxAdd.tsx = 仅新增。
    loaders.push(() => import(`./pages/${module}/${dirPascal}/${dirPascal}${page}.tsx`));
  });
  // 顶层：原始末段优先（同 midDirs 分支的兜底逻辑）
  if (rawPage && rawPage !== page) {
    loaders.push(() => import(`./pages/${module}/${rawPage}/${rawPage}.tsx`));
    loaders.push(() => import(`./pages/${module}/${rawPage}/index.tsx`));
  }
  loaders.push(() => import(`./pages/${module}/${page}/${page}.tsx`));
  loaders.push(() => import(`./pages/${module}/${page}/index.tsx`));
  return loaders;
};

const loopMenuItem = (menus: MenuItem[], pId: number | string): RouteItem[] => {
  return menus.flatMap((item) => {
    let Component: React.ComponentType<any> | null = null;
    const buttonRoutes: RouteItem[] = [];

    // 无 path 的菜单（如仅用于按钮权限的菜单）不注册路由。
    // 路由扁平化后，它们若生成 path='' 的顶级路由会污染路由表并可能抢占 '/' 的匹配。
    if (!item.path) return [];

    // 组件型菜单（category=2 && isComponent=1，如 /formmode/workflowdesign、
    // /workflow/create/start）是路由载体而非导航页：路由由下方 componentButtons
    // （按钮数据分支）注册——那里按 is_open 正确区分「布局内页 / 顶层独立页」。
    // 若在此再按菜单页注册一份布局版路由，会与按钮分支的路由重复（独立页语义被
    // 布局版抢占），还会把父菜单（如 /workflow/create）被 navChild 误判成分组。
    // 组件型菜单（category=2 && isComponent=1）：不注册自身的菜单页路由（见下方
    // `const children` 之后的早退）。但**不能在此 return**——其名下可能还挂着子组件页
    // （如 exceldesign 下挂 excel_preview_page），必须让下方的按钮收集逻辑执行到，
    // 否则这类「嵌套组件页」永远注册不了 → 直接访问 404。
    const isComponentMenu = Number(item.category) === 2 && Number(item.isComponent) === 1;

    if (item.path) {
      const formattedPath = Func.formatRoutePath(item.path);
      const pathParts = formattedPath.split('/').filter(Boolean);

      // 方案C：表单数据菜单 path=/formmode/formview/{formId}，末段是数字ID；
      // 每个方案独立菜单时追加 /scheme/{schemeId}，同样不能当作组件名推导。
      const isFormDataMenuPath = /^\/formmode\/formview\/\d+(?:\/scheme\/\d+)?$/.test(String(item.path || ''))
        || isModelViewMenuCode(item.code);
      // 新增/编辑页同理：/formmode/formview/aae[/scheme/{schemeId}] 统一映射到 FormViewAae。
      const isFormDataAaeMenuPath = /^\/formmode\/formview\/aae(?:\/scheme\/\d+)?$/.test(String(item.path || ''))
        || isModelAaeMenuCode(item.code);
      const rawPage = isFormDataMenuPath ? 'formview' : (isFormDataAaeMenuPath ? 'aae' : pathParts[pathParts.length - 1]);
      const [module, page] = [toPascalCase(pathParts[0]), toPascalCase(rawPage)];

      // 子按钮组件页收集：对**所有带 path 的菜单**执行（含顶级单段菜单），
      // 否则其子组件页永远不会被收集 → 直接访问 404。
      // 原逻辑只在 pathParts.length >= 2 分支内执行，导致挂在顶级菜单
      // （单段路径，如 /workflowmodeling）下的组件页注册不了。
      {
        const buttonsData = getButtons();
        console.log('从 localStorage 获取按钮数据:', buttonsData);

        const findButtonItems = (list: any[], targetId: string): any[] => {
          const results: any[] = [];
          for (const btn of list) {
            if (btn.children) {
              const matched = btn.children.filter((child: any) => child.parentId === targetId);
              if (matched.length > 0) results.push({ ...btn, children: matched });
              results.push(...findButtonItems(btn.children, targetId));
            }
          }
          return results;
        };
        const relatedButtons = findButtonItems(buttonsData, item.id);
        console.log(`与菜单 ${item.name} (id: ${item.id}) 关联的按钮：`, relatedButtons);

        // 按钮型组件页：category=2 + is_component=1 + 带 path 才注册路由；
        // is_open=2 的按「独立页」处理（顶层挂载、不套 ProLayout 外壳）。
        const componentButtons: Array<{ item: any; standalone: boolean }> = [];
        relatedButtons.forEach((button) => {
          button.children?.forEach((item1: any) => {
            if (item1.category === 2 && item1.isComponent === 1 && item1.path) {
              componentButtons.push({ item: item1, standalone: item1.isOpen === 2 });
            }
          });
        });

        componentButtons.forEach(({ item: item1, standalone }) => {
              // ⚠️ 必须用「原始菜单 path」分段，不能用 Func.formatRoutePath：后者会把整条
              // path 转小写（/formmode/exceldesign/ExcelPreviewPage → .../excelpreviewpage），
              // 丢弃 PascalCase 词边界，与磁盘文件名（ExcelPreviewPage.tsx）不符 → 加载失败。
              const rawParts = String(item1.path || '').split('/').filter(Boolean);
              const lastSegment = rawParts[rawParts.length - 1];
              const moduleSeg = toPascalCase(rawParts[0]);
              // 表单新增编辑页是组件型菜单（category=2/isComponent=1），走按钮分支；
              // 方案专属 path 末段是 schemeId，必须显式还原成 aae，否则会按数字推组件而 404。
              const isFormDataAaeButton = /^\/formmode\/formview\/aae(?:\/scheme\/\d+)?$/.test(String(item1.path || ''))
                || isModelAaeMenuCode(item1.code);
              const componentName = isFormDataAaeButton ? 'Aae' : toPascalCase(lastSegment);
              const rawPageForLoader = isFormDataAaeButton ? 'aae' : lastSegment;
              // 中间目录段（3 段以上路径的第 2..n-1 段），如 exceldesign → 目录 ExcelDesign。
              // aae 固定按 FormView 目录解析（磁盘文件 FormViewAae.tsx）。
              const midDirs = isFormDataAaeButton
                ? ['formview']
                : (rawParts.length > 2 ? rawParts.slice(1, -1) : []);
              //
              // ⚠️⚠️ 必须复用菜单页分支的 buildComponentLoaders，不要自己拼模板字符串：
              // 实测（2026-10-10）自己写的 `import(\`./pages/${a}/${b}/${c}.tsx\`)` 会被
              // utoopack 判定 "Cannot find module as expression is too dynamic" 而全部失败；
              // 而 buildComponentLoaders 内同款模板在菜单页（/system/workflow）实测可用。
              // 传参口径：module=模块目录，page=组件名，midDirs=中间目录（模块/中间目录/组件）。
              // rawPage 传「原始末段」：buildComponentLoaders 会额外生成 rawPage 形态的候选，
              // 用于 toPascalCase 推错的名字——ExcelPreviewPage 会被拆成 ExcelpreViewPage
              // （词典里 View 先于 Preview 命中，preview → pre+View），只有原始形态才对得上；
              // 而 aae/add 类反过来靠 toPascalCase + 旧命名候选命中（FormManageAae/ProductAdd）。
              const componentLoaders = buildComponentLoaders(
                moduleSeg,
                componentName,
                rawPageForLoader,
                midDirs,
              );
              console.log(
                `按钮组件路径：${moduleSeg}/${midDirs.join('/')}${midDirs.length ? '/' : ''}${componentName}.tsx（path=${item1.path}）`,
              );

              const ButtonComponent = React.lazy(
                () =>
                  new Promise((resolve, _reject) => {
                    const tryImport = (index: number) => {
                      if (index >= componentLoaders.length) {
                        console.error('按钮组件导入失败，全部候选未命中，path=', item1.path);
                        message.error(`按钮组件加载失败：${item1.path}（详见控制台）`);
                        import('./pages/exception/404').then((mod) => resolve(mod as any));
                        return;
                      }
                      componentLoaders[index]()
                        .then((mod) => resolve(mod))
                        .catch((error) => {
                          // 打印真实错误：此前 catch 直接吞掉异常，只能看到“候选全失败”
                          // 却定位不到根因（模块不存在 / 打包器解析失败 / chunk 加载失败）。
                          console.error(
                            `按钮组件候选导入失败 [候选${index + 1}]（path=${item1.path}）：`,
                            error,
                          );
                          tryImport(index + 1);
                        });
                    };
                    tryImport(0);
                  }),
              );

              const componentRoute: any = {
                path: item1.path,
                name: item1.name,
                // 菜单名即数据库文案，不走 intl 查找（避免控制台刷 Missing message 告警）
                locale: false,
                id: item1.id,
                parentId: item1.parentId,
                // ⚠️ 必须显式 hideInMenu：本项目的 ProLayout 是 route 模式（.umi/plugin-layout/Layout.tsx
                // 直接把 clientRoutes 作为 route 传入，menu.request 不在菜单消费链上），
                // 带 name 的路由默认渲染成左侧菜单项。组件型页面只是路由载体，必须从菜单剔除。
                hideInMenu: true,
                // 独立页：显式 layout:false（顶层挂载时兜底，防被布局插件包裹）
                ...(standalone ? { layout: false } : {}),
                element: (
                  <React.Suspense
                    fallback={
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minHeight: '400px',
                          padding: '20px',
                          textAlign: 'center',
                        }}
                      >
                        <div style={{ marginBottom: '16px' }}>
                          <Spin size="large" description="加载中..." />
                        </div>
                        <p style={{ fontSize: '14px', color: '#666', marginTop: '16px' }}>
                          正在加载页面，请稍候...
                        </p>
                      </div>
                    }
                  >
                    <ButtonComponent />
                  </React.Suspense>
                ),
              };
              if (standalone) {
                // 独立页：交由 patchClientRoutes 挂到顶层（无 ProLayout/左侧菜单）。
                // 清掉 parentId，避免被路由转换当作某菜单下的子路由处理。
                delete componentRoute.parentId;
                standaloneRoutes.push(componentRoute);
              } else {
                buttonRoutes.push(componentRoute);
              }
        });

      } // 子组件收集块结束

      if (pathParts.length >= 2) {
        // 组件加载候选（按命中概率排序）：
        // ① ./pages/{Module}/{Mid}/{Page}.tsx    嵌套：/workflow/create/start → ./pages/Workflow/Create/Start.tsx
        // ② ./pages/{Module}/{Page}/{Page}.tsx   常规：/system/user → ./pages/System/User/User.tsx
        // ③ ./pages/{Module}/{Page}/index.tsx     目录入口：/account/settings → ./pages/Account/Settings/index.tsx
        // ④ 大小写变体：菜单 path 经 toPascalCase 推导出的目录名可能与磁盘实际大小写不一致
        //    （如 /system/topmenu → TopMenu，而目录实际是 Topmenu；打包器按精确路径匹配，大小写不符即失败）
        // 中间段（3 段以上路径的第 2..n-1 段）参与嵌套目录推导，例如 /workflow/create/start 的 create。
        // 方案C：/formmode/formview/{formId} 的 formview 是组件段，不是中间目录，
        // 否则会按嵌套目录 ./pages/Formmode/Formview/Formview.tsx 推导而 404。
        const midDirs = isFormDataMenuPath
          ? []
          : (isFormDataAaeMenuPath ? ['formview'] : (pathParts.length > 2 ? pathParts.slice(1, -1) : []));
        const componentPath = `./pages/${module}/${page}/${page}.tsx`;
        const componentIndexPath = `./pages/${module}/${page}/index.tsx`;
        const loaders = buildComponentLoaders(module, page, rawPage, midDirs);
        console.log(
          `组件路径：${componentPath}（嵌套：${midDirs.length > 0 ? `./pages/${module}/${midDirs.map(toPascalCase).join('/')}/${page}.tsx | ` : ''}兜底：${
            rawPage !== page ? `./pages/${module}/${rawPage}/${rawPage}.tsx | ` : ''
          }index）`,
        );

        Component = React.lazy(
          () =>
            new Promise((resolve, _reject) => {
              const tryImport = (index: number) => {
                if (index >= loaders.length) {
                  console.error('组件导入失败，已尝试候选数：', loaders.length, componentPath, componentIndexPath);
                  message.error(`页面组件加载失败：${componentPath} / ${componentIndexPath}（详见控制台）`);
                  import('./pages/exception/404').then((mod) => resolve(mod as any));
                  return;
                }
                loaders[index]()
                  .then((mod) => resolve(mod))
                  .catch(() => tryImport(index + 1));
              };
              tryImport(0);
            }),
        );
      } else if (pathParts.length === 1) {
        // 单段顶级路径（如 /message → ./pages/Message/index.tsx）：
        // 多段路径在上方按 module/page 两级推导组件，单段路径拆不出两级，
        // 此前直接跳过导致 Component=null ⇒ 路由命中但页面空白（2026-10-07 消息中心踩坑）。
        // 约定单段路径解析模块级页面：./pages/{Module}/index.tsx 或 ./pages/{Module}/{Module}.tsx。
        // （module 已由上方统一推导，此处不再重复声明）
        const loaders: Array<() => Promise<any>> = [
          () => import(`./pages/${module}/index.tsx`),
          () => import(`./pages/${module}/${module}.tsx`),
        ];
        Component = React.lazy(
          () =>
            new Promise((resolve, _reject) => {
              const tryImport = (index: number) => {
                if (index >= loaders.length) {
                  console.error('组件导入失败（单段路径）：', `./pages/${module}/index.tsx`);
                  message.error(`页面组件加载失败：./pages/${module}/index.tsx（详见控制台）`);
                  import('./pages/exception/404').then((mod) => resolve(mod as any));
                  return;
                }
                loaders[index]()
                  .then((mod) => resolve(mod))
                  .catch(() => tryImport(index + 1));
              };
              tryImport(0);
            }),
        );
      }
    }

    const children = item.children || [];

    // 组件型菜单早退：自身不生成菜单页路由（避免与按钮分支重复注册、避免独立页语义
    // 被布局版抢占），但要把它名下收集到的按钮组件页带出去——嵌套组件页
    // （exceldesign → excel_preview_page）就靠这里注册。
    if (isComponentMenu) {
      return [...buttonRoutes, ...loopMenuItem(children, item.id)];
    }

    // 仅当存在「位于本路径之下的子页面」时，本菜单才是纯分组，渲染成重定向；
    // 否则（子项只是按钮权限无 path，或跨命名空间如 /system/workflow 下的
    // /formmode/workflowdesign）本菜单本身就是一个页面，必须渲染自己的组件，
    // 不然会被 <Navigate to="" /> 空转，表现为「打开了但是一片空白 / 404」。
    // ⚠️ 组件型菜单（category=2，如 /workflow/create/start 挂在 /workflow/create 下）
    // 只是路由载体，不算「子页面」——否则 /workflow/create 会被误判成分组、
    // 一进菜单就重定向到发起页，「新建流程」的已发布流程列表永远打不开。
    const navChild = children.find(
      (c: any) =>
        c.path &&
        Number(c.category) !== 2 &&
        String(c.path).startsWith(`${item.path}/`),
    );

    // 扁平化：本菜单与其子菜单都作为顶层兄弟路由挂到 '/' 下（不再嵌套 children），
    // 避免子菜单使用跨命名空间绝对路径被嵌套而触发
    // "Absolute route path ... nested under path ... is not valid" 报错。
    return [
      {
        path: item.path,
        name: item.name,
        // 菜单名即数据库中的最终文案，不再走 intl 查找（否则控制台刷 Missing message 告警）
        locale: false,
        icon: item.icon,
        id: item.id,
        parentId: pId,
        element: navChild ? (
          <Navigate to={navChild.path} replace />
        ) : (
          <React.Suspense
            fallback={
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: '400px',
                  padding: '20px',
                  textAlign: 'center',
                }}
              >
                <div style={{ marginBottom: '16px' }}>
                  <Spin size="large" description="加载中..." />
                </div>
                <p
                  style={{
                    fontSize: '14px',
                    color: '#666',
                    marginTop: '16px',
                  }}
                >
                  正在加载页面，请稍候...
                </p>
              </div>
            }
          >
            {Component && <Component />}
          </React.Suspense>
        ),
      },
      ...loopMenuItem(children, item.id),
      ...buttonRoutes,
    ];
  });
};

export function render(oldRender: () => void) {
  // 手机端宽表格变卡片：给 td 补 data-label（取自表头），CSS 在 <=767px 下显示列名
  setupMobileTableLabels();
  setTimeout(async () => {
    // 动态路由拉取加重试：开发期 HMR 重编译、代理抖动、后端服务重启窗口都可能造成瞬时
    // 超时/失败。此前一失败就跳登录页，会让「token 仍有效」的用户误以为掉线被踢出。
    // 策略：最多 3 次（0.8s/1.6s 退避），仅 401 才认定登录态失效跳登录；
    // 其余失败进应用并提示刷新（菜单可能为空，刷新即可恢复）。
    const statusOf = (e: any) =>
      e?.response?.status ?? e?.status ?? e?.response?.data?.code ?? e?.data?.code;
    let menuData: any = null;
    let lastErr: any = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        menuData = await dynamicRoutes();
        lastErr = null;
        break;
      } catch (e: any) {
        lastErr = e;
        if (statusOf(e) === 401) break;
        await new Promise((r) => setTimeout(r, attempt * 800));
      }
    }
    try {
      if (lastErr) {
        if (statusOf(lastErr) === 401) {
          pushToLoginWithRedirect();
        } else {
          // ⚠️ 动态菜单接口（/blade-system/menu/routes）在 dev 长期因 blade-system 注册抖动而 404，
          // 而登录时已把同一份路由落盘到 sword-routes（Login.tsx setRoutes）。
          // 旧实现直接 extraRoutes=[] + 2s 后 reload：reload 并不会让 blade-system 恢复，
          // 反而打断首次导航（page.goto ERR_ABORTED）、把「直接访问 /workflow/supervise」
          // 等深链渲染成门户首页。改为优先用缓存路由继续构建路由表；只有无 token 或
          // 缓存为空（真正的首次登录尚未落盘）才保留 reload 兜底。
          const cached = getToken() ? getRoutes() : [];
          if (cached.length) {
            console.warn('动态菜单拉取失败，回退 sword-routes 缓存（%d 条）', cached.length);
            extraRoutes = formatRoutes(cached);
            // 按钮数据同理：缓存有就继续用，没有再尝试拉一次（下方按钮分支会处理）
            // 清掉历史 guard：本次已用缓存恢复，不应让旧 guard 挡住下次真实故障的 reload
            try {
              sessionStorage.removeItem('menu_reload_guard');
            } catch {
              /* ignore */
            }
          } else {
            console.error('动态菜单拉取失败（已重试）：', lastErr);
            message.error('菜单加载失败（网络/服务波动），正在自动刷新恢复...');
            extraRoutes = [];
            try {
              const guardKey = 'menu_reload_guard';
              if (!sessionStorage.getItem(guardKey)) {
                sessionStorage.setItem(guardKey, String(Date.now()));
                setTimeout(() => window.location.reload(), 2000);
              }
            } catch (e) {
              console.warn('设置自动刷新 guard 失败', e);
            }
          }
        }
      } else {
        // 菜单拉取成功：清掉自动刷新 guard，避免影响后续正常刷新
        try {
          sessionStorage.removeItem('menu_reload_guard');
        } catch (e) {
          /* ignore */
        }
        // ⚠️ 按钮型组件页（category=2 + isComponent=1 + path，如流程设计器 /formmode/workflowdesign）
        // 的路由注册依赖按钮数据（getButtons() 读 localStorage）。而按钮数据在 getInitialState
        // 里才拉取，晚于本 render ⇒ 首次进入（sword-buttons 无缓存）路由会漏注册，进入即 404。
        // 故此处若缓存为空先拉一次按钮并落盘，再构建路由，保证按钮组件页首次即可用。
        if (!(getButtons() || []).length) {
          // ⚠️ 首次进入时 token 可能尚未就绪，/menu/buttons 会 401（AxiosError）。
          // 原实现只 warn，导致所有按钮型组件页（流程设计器 / 门户设计器 / Excel 设计…）
          // 首次直接进入即 404，且后续 render 不会补注册（getInitialState 成功时按钮才落盘，
          // 但路由已在首屏 patch 完成）。故这里做有限次退避重试。
          const delays = [0, 300, 800];
          for (let attempt = 0; attempt < delays.length; attempt += 1) {
            if (delays[attempt] > 0) {
              await new Promise((r) => setTimeout(r, delays[attempt]));
            }
            try {
              const buttons = pickPayload(await dynamicButtons()) || [];
              if (buttons.length) {
                setButtons(buttons);
                break;
              }
            } catch (e) {
              console.warn(
                `按钮数据预加载失败（第 ${attempt + 1}/${delays.length} 次），按钮型组件页可能不可用：`,
                e,
              );
            }
          }
        }
        // 兼容两种形态：拦截器已拆包时 menuData.data 就是路由数组；
        // 未拆包（umi 包装对象）时 menuData.data 是 ApiResponse，由 formatRoutes 内部再取 .data。
        extraRoutes = formatRoutes(pickPayload(menuData));
        const urlParams = new URL(window.location.href).searchParams;
        const redirect = urlParams.get('redirect');
        // ⚠️ 只有「确实拿到了菜单（=已登录）」才自动跳回 redirect。
        // 未登录时后端返回空列表（不报错，走的是 try 分支），若此时直接 push(redirect)，
        // 会被 onPageChange 以「无 currentUser」打回登录页，而打回时丢了 redirect 参数
        // → 登录后只能去默认首页，回不到原页面（/user/login?redirect=xxx 失效的根因）。
        if (redirect && extraRoutes.length > 0) {
          history.push(redirect);
        }
      }
      oldRender();
    } catch (_e) {
      pushToLoginWithRedirect();
      oldRender();
    }
  }, 500);
}

export async function getInitialState(): Promise<{
  settings?: Partial<LayoutSettings>;
  currentUser?: API.CurrentUser;
  buttons?: any[];
  loading?: boolean;
  fetchUserInfo?: () => Promise<API.CurrentUser | undefined>;
  settingDrawerOpen?: boolean;
}> {
  const fetchUserInfo = async () => {
    try {
      const res = await queryCurrentUser();
      console.log('用户信息响应:', res);
      // 响应可能直接就是用户对象，也可能是 {data: 用户对象}，统一剥取
      const user = pickPayload(res) as API.CurrentUser & { id?: string | number };
      // ⚠️ 后端 /blade-system/user/info 返回的用户主键是 id（没有 userid 字段），
      // 而全项目（消息中心、工作流、头像下拉等）统一读 currentUser?.userid。
      // 此处归一化 id → userid，避免下游静默取空（如 FloatingMessageBox 拿不到用户 ID 直接不渲染）。
      if (user && user.userid === undefined && user.id !== undefined) {
        user.userid = String(user.id);
      }
      return user;
    } catch (_error) {
      console.error('获取用户信息失败:', _error);
      // 保留来源地址，登录后跳回（而非落到默认首页）
      pushToLoginWithRedirect();
    }
    return undefined;
  };

  const fetchButtons = async () => {
    try {
      const response = await dynamicButtons();
      console.log('按钮权限 API 响应:', response);
      const buttonsData = pickPayload(response) || [];

      setButtons(buttonsData);
      console.log('按钮权限已加载:', buttonsData);
      console.log('按钮权限存储到 localStorage:', JSON.stringify(buttonsData));

      return buttonsData;
    } catch (error) {
      console.error('获取按钮权限失败:', error);
      return [];
    }
  };

  const { location } = history as typeof history & { location: { pathname: string } };

  const savedFormData = getSavedFormData();
  if (savedFormData) {
    console.log('检测到保存的表单数据:', savedFormData);
  }

  if (location.pathname !== loginPath) {
    const [currentUser, buttons] = await Promise.all([
      fetchUserInfo(),
      fetchButtons(),
    ]);
    // 登录时加载当前用户保存的主题设置（若存在），合并到布局 settings，实现「按用户加载主题」
    let settings = defaultSettings as Partial<LayoutSettings>;
    const savedTheme = currentUser?.themeSetting;
    if (savedTheme) {
      try {
        const parsed = JSON.parse(savedTheme);
        settings = { ...settings, ...parsed };
      } catch {
        // 主题配置损坏则忽略，回退默认
      }
    }
    // 必须在这里同步：发起页等全屏路由不渲染 ProLayout，layout 里的同步不会执行。
    // getInitialState 在 Provider 挂载前跑完，模块快照就绪后新页签首帧就能拿到正确主题。
    syncThemeSettings(settings);
    return {
      fetchUserInfo,
      currentUser,
      buttons,
      settings,
    };
  }
  const defaultTheme = defaultSettings as Partial<LayoutSettings>;
  syncThemeSettings(defaultTheme);
  return {
    fetchUserInfo,
    settings: defaultTheme,
  };
}

const loopMenuItem1 = (menus: MenuDataItem[]): MenuDataItem[] =>
  menus.map(({ icon, routes, children, ...item }) => ({
    ...item,
    // 菜单名来自 blade_menu（数据库里就是最终展示文案），显式关掉路由级国际化：
    // 否则 ProLayout 会把菜单名当 intl key（顶层 menu.<名>、多层 menu.<父>.<子>）去查，
    // 控制台每页刷上百条 "Missing message" 告警。
    locale: false,
    icon: icon && icons[icon as keyof typeof icons] ? React.createElement(icons[icon as keyof typeof icons]) : undefined,
    // ⚠️ children 与 routes 都要递归处理：
    // formatRoutes（utils.ts）把后端的 item.children 原样挂在 item.routes 旁边，两者是同一批节点，
    // 但 transformRoute 优先读 item.children 作为子菜单（bigfishCompatibleConversions 会删掉 routes）。
    // 此前只递归了 routes，导致 children 子树里的节点没有 locale:false，
    // 其 intl key 变成 "menu.<父>.<子>"，控制台继续刷 Missing message 告警。
    routes: routes && loopMenuItem1(routes),
    children: children && loopMenuItem1(children),
  }));

/**
 * 递归剔除菜单树中所有层级的「组件型菜单」（category=2 && isComponent=1，如
 * /formmode/workflowdesign、/workflow/create/start）。它们只是路由载体，随
 * /menu/rules 下发时挂在某个一级菜单之下（如 workflow_design 挂在 /system/workflow 下），
 * 不能出现在左侧菜单；路由注册由 patchClientRoutes / loopMenuItem 的按钮分支负责。
 * 此前只在顶层数组上 filter，嵌套子节点漏过滤，导致设计器/发起页显示进了侧边栏。
 */
const stripComponentMenus = (menus: MenuDataItem[] = []): MenuDataItem[] =>
  menus
    .filter((item: any) => Number(item?.category) !== 2)
    .map((item: any) => {
      const next = { ...item };
      if (Array.isArray(next.routes)) next.routes = stripComponentMenus(next.routes);
      if (Array.isArray(next.children)) next.children = stripComponentMenus(next.children);
      return next;
    });

/* ==================== 全局主题（主色 / 暗黑 / 紧凑） ====================
 * SettingDrawer 改的是 initialState.settings（colorPrimary / navTheme / compact），
 * 必须注入 antd ConfigProvider 才能让左侧菜单树/顶导航/按钮/容器同步变色：
 *   · colorPrimary → theme.token.colorPrimary
 *   · navTheme=realDark → theme.darkAlgorithm（否则只有 ProLayout 骨架变暗、内容区仍亮色）
 *   · compact → theme.compactAlgorithm
 *
 * ⚠️ Provider 必须挂在 rootContainer（ProLayout 外层）：挂在 childrenRender 内只能包住
 * 内容区，左侧菜单树在 ProLayout 内部会被漏掉（表现为"点一下才更新"）。
 * 而 rootContainer 不在 umi Provider 作用域内、拿不到 initialState，故用
 * 「模块变量 + 自定义事件」桥接，不引入任何新依赖。
 */
interface ThemeSnapshot {
  colorPrimary?: string;
  navTheme?: string;
  compact?: boolean;
}
let themeSnapshot: ThemeSnapshot = {};
const THEME_TOKEN_EVENT = 'app:theme-token-change';

const sameTheme = (a: ThemeSnapshot, b: ThemeSnapshot) =>
  a.colorPrimary === b.colorPrimary && a.navTheme === b.navTheme && a.compact === b.compact;

function syncThemeSettings(settings: any) {
  const next: ThemeSnapshot = {
    colorPrimary: settings?.colorPrimary || undefined,
    navTheme: settings?.navTheme,
    compact: !!settings?.compact,
  };
  if (sameTheme(themeSnapshot, next)) return;
  themeSnapshot = next;
  if (typeof document !== 'undefined') {
    // 让页面样式能区分「暗黑 / 非暗黑」：模板标签底色等非语义配色只在暗黑下让位给主题色，
    // 浅色模式下仍按 Univer 设计器里选好的样式原样呈现。
    document.documentElement.dataset.theme = next.navTheme === 'realDark' ? 'dark' : 'light';
  }
  if (typeof window !== 'undefined') {
    // ⚠️ 必须把事件派发挪出渲染阶段：syncThemeSettings 是在布局函数体（渲染期）被调用的，
    // 若同步 dispatch，ThemeTokenProvider 的监听器会在「别的组件正在渲染」时 setSnapshot，
    // 触发 React 告警 "Cannot update a component (ThemeTokenProvider) while rendering
    // a different component"，且首屏每个页面都会报一次。改为微任务派发即可避开。
    Promise.resolve().then(() => window.dispatchEvent(new Event(THEME_TOKEN_EVENT)));
  }
}

/** 主题快照 → antd theme 配置（暗黑/紧凑算法 + 主色 token） */
const toAntdTheme = (s: ThemeSnapshot) => {
  const algorithms: any[] = [];
  if (s.navTheme === 'realDark') algorithms.push(antdTheme.darkAlgorithm);
  if (s.compact) algorithms.push(antdTheme.compactAlgorithm);
  return {
    token: { colorPrimary: s.colorPrimary || undefined },
    algorithm: algorithms.length
      ? (algorithms.length === 1 ? algorithms[0] : algorithms)
      : antdTheme.defaultAlgorithm,
  };
};

/** 全局主题 Provider：主色/暗黑/紧凑变化时全站（含 ProLayout 菜单树）即时刷新 */
const ThemeTokenProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
	const [snapshot, setSnapshot] = useState<ThemeSnapshot>(themeSnapshot);

	useEffect(() => {
		const onChange = () => setSnapshot({ ...themeSnapshot });
		window.addEventListener(THEME_TOKEN_EVENT, onChange);
		return () => window.removeEventListener(THEME_TOKEN_EVENT, onChange);
	}, []);

	return (
		<ConfigProvider theme={toAntdTheme(snapshot)}>
			{/* antd <App>：提供 message/modal/notification 的上下文。
			 * 静态方法（message.xxx / Modal.confirm）拿不到 ConfigProvider 的动态主题，
			 * antd 会告警 "Static function can not consume context like dynamic theme"，
			 * 且暗黑/紧凑模式下弹层不跟随主题。页面内改用 App.useApp() 取实例。 */}
			<AntApp>
				{/* 设计令牌 → CSS 变量：让页面自有样式与传送门内容也能跟随主题 */}
				<ThemeCssVarBridge />
				{children}
			</AntApp>
		</ConfigProvider>
	);
};

/**
 * 只持久化「主题相关」字段到用户表。
 * defaultSettings 里混着 clientId/clientSecret/auth.publicKey/authUrl/reportUrl 等
 * 系统全局配置，若整份 settings 序列化存库会把密钥写进 blade_user.theme_setting（安全隐患）。
 * 这里按白名单 pick，避免污染用户主题数据。
 */
const THEME_PERSIST_KEYS = [
  'navTheme', 'colorPrimary', 'layout', 'contentWidth',
  'fixedHeader', 'fixSiderbar', 'colorWeak', 'splitMenus', 'compact',
  'headerRender', 'footerRender', 'menuRender', 'menuHeaderRender',
  'siderMenuType', // 侧边菜单类型(sub/group)：SettingDrawer 用此字段，漏掉会导致改了保存后丢失
] as const;

/**
 * 主题抽屉底部操作栏（恢复默认 / 保存主题）。
 *
 * <p>必须在 React 组件内用 App.useApp() 取 message 实例，不能用 antd 静态 message：
 * 动态主题（ConfigProvider）下静态 message 会告警 "Static function can not consume
 * context like dynamic theme"，且弹层不跟随暗黑/主色。footer 在 SettingDrawer 内渲染，
 * 处于 ThemeTokenProvider 的 <AntApp> 子树中，可安全拿到上下文 message。</p>
 */
const ThemeDrawerFooter: React.FC<{
  settings: Partial<LayoutSettings> | undefined;
  setInitialState: (fn: (pre: any) => any) => void;
}> = ({ settings, setInitialState }) => {
  const { message } = AntApp.useApp();

  const handleSaveTheme = async () => {
    if (!settings) return;
    // 只存主题字段，剔除 clientSecret/auth 等系统配置（BUG-15）
    const themeOnly: Record<string, any> = {};
    THEME_PERSIST_KEYS.forEach((k) => {
      if ((settings as any)[k] !== undefined) themeOnly[k] = (settings as any)[k];
    });
    const payload = JSON.stringify(themeOnly);
    try {
      const res = await httpRequest('/api/blade-system/user/theme-setting', {
        method: 'POST',
        data: { themeSetting: payload },
      });
      // 响应形态：umi 包装 { data: ApiResponse }；data 为 boolean 时 pickPayload 会多剥一层，
      // 直接定位 ApiResponse 的成功标识，兼容「包装对象 / ApiResponse 直出」。
      const r = res as any;
      const api = r?.data && typeof r.data === 'object' && r.data.success !== undefined ? r.data : r;
      if (api?.success) {
        message.success('主题设置已保存');
        setInitialState((pre) => ({
          ...pre,
          currentUser: pre.currentUser
            ? { ...pre.currentUser, themeSetting: payload }
            : pre.currentUser,
        }));
      } else {
        message.error(api?.msg || '主题设置保存失败');
      }
    } catch {
      message.error('主题设置保存失败');
    }
  };

  const handleResetTheme = () => {
    setInitialState((pre) => ({ ...pre, settings: defaultSettings as Partial<LayoutSettings> }));
    message.success('已恢复默认主题，点击「保存主题」可生效');
  };

  return (
    <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
      <Button onClick={handleResetTheme}>恢复默认</Button>
      <Button type="primary" onClick={handleSaveTheme}>保存主题</Button>
    </Space>
  );
};

/**
 * 主题令牌 → :root CSS 变量桥接。
 *
 * <p>antd 的 ConfigProvider 只对 React 组件生效；页面自有 CSS 与行内硬编码色
 * （尤其 Modal 渲染到 body 传送门里的内容）拿不到令牌，改主色/开暗黑时
 * 就表现为「页面不跟随主题」。这里把当前生效的设计令牌镜像成一组
 * {@code --th-*} 变量挂到 documentElement，任意位置（含 portal）都能用
 * {@code var(--th-*, 回退值)} 消费；主题变化时 effect 依赖 token 自动同步。</p>
 */
const ThemeCssVarBridge: React.FC = () => {
	const { token } = antdTheme.useToken();
	useEffect(() => {
		const root = document.documentElement;
		const vars: Record<string, string> = {
			'--th-primary': token.colorPrimary,
			'--th-primary-bg': token.colorPrimaryBg,
			'--th-primary-bg-hover': token.colorPrimaryBgHover,
			'--th-primary-border': token.colorPrimaryBorder,
			'--th-success': token.colorSuccess,
			'--th-success-bg': token.colorSuccessBg,
			'--th-warning': token.colorWarning,
			'--th-warning-bg': token.colorWarningBg,
			'--th-warning-border': token.colorWarningBorder,
			'--th-error': token.colorError,
			'--th-error-bg': token.colorErrorBg,
			'--th-bg-container': token.colorBgContainer,
			'--th-bg-layout': token.colorBgLayout,
			'--th-bg-elevated': token.colorBgElevated,
			'--th-fill-quaternary': token.colorFillQuaternary,
			'--th-border': token.colorBorderSecondary,
			'--th-text': token.colorText,
			'--th-text-secondary': token.colorTextSecondary,
			'--th-text-tertiary': token.colorTextTertiary,
			'--th-text-quaternary': token.colorTextQuaternary,
		};
		Object.entries(vars).forEach(([k, v]) => {
			if (v) root.style.setProperty(k, v);
		});
		return () => {
			Object.keys(vars).forEach((k) => root.style.removeProperty(k));
		};
	}, [token]);
	return null;
};

/**
 * 左侧菜单数据源（全站唯一实现）。
 *
 * <p>门户页（/portal/*、/welcome）与后台页共用这一个函数——此前两处各写一份
 * `stripComponentMenus(formatRoutes(extraRoutes))`，容易漂移，也是"直接访问 /"与
 * "登录进入"两侧边栏不一致的隐患之一。
 *
 * <p>说明：后端 /menu/routes 会一并下发「组件型菜单」（category=2 && isComponent=1，
 * 如 Excel 预览 / 流程审批），它们是独立页的路由载体，不应出现在左侧菜单；
 * 路由注册由 patchClientRoutes 负责，这里递归剔除所有层级的 category=2。
 */
const buildMenuData = async () => {
  const menuRoutes = stripComponentMenus(formatRoutes(extraRoutes));
  return loopMenuItem1(menuRoutes);
};

export const layout: RunTimeLayoutConfig = ({
  initialState,
  setInitialState,
}) => {
  console.log(initialState?.currentUser?.name);
  console.log(initialState?.currentUser?.userid);

  /* ==================== 统一布局体系 ====================
   * 全站只有一套 ProLayout 壳（见下面唯一 return），门户与后台共用：
   *   · 布局/左侧菜单(buildMenuData)/顶导航(TopNavMenu)/主题(renderShell + settings) 完全一致
   *   · /portal/design 设计器是全屏工作台 → 不渲染侧边菜单、顶部导航与页脚，最大化画布
   *   · 门户页（/portal/*、/welcome）只做少量覆盖：不挂水印/背景图、内容贴边、显式 logo
   * 历史教训：曾拆成「门户壳 / 后台壳」两个提前 return 的分支，导致直接访问 "/" 与
   * 登录进入两侧边栏/主题不一致、切页面时 ProLayout 整体重建（像"跳到另一个地方"）、
   * 主题设置在门户页不生效。现统一为单一壳 + 少量覆盖项，杜绝再次漂移。
   */
  const { pathname } = (history as typeof history & { location: { pathname: string } }).location;

  // 同步当前用户主题（主色/暗黑/紧凑）到全局 ConfigProvider（登录时已合并 themeSetting）
  syncThemeSettings(initialState?.settings);

  /**
   * 全局壳层（SettingDrawer 主题抽屉 + 全局消息悬浮框）：门户壳与默认壳**共用**。
   *
   * <p>历史坑：门户壳分支是提前 return 的，早期没有挂这段，导致门户页出现三个症状——
   * ① 右下角全局消息悬浮框缺失；② 右侧浮动齿轮消失；
   * ③ 头像下拉「主题设置」点击无反应（AvatarDropdown 只 setInitialState({settingDrawerOpen:true})，
   * 没有 SettingDrawer 消费这个状态，等于点了没动静）。
   */
  const renderShell = (children: React.ReactNode) => {
    return (
      <>
        {children}
        <SettingDrawer
          disableUrlParams
          enableDarkTheme
          settings={initialState?.settings}
          // SettingDrawer 的抽屉 open 由内部 state 控制，但 drawerProps.open 会覆盖它，
          // 导致浮动齿轮（setOpen 改内部 state）点了没反应。
          // 改用受控项 collapse + onCollapseChange 驱动 open，齿轮与「主题设置」菜单都能正常开关。
          collapse={initialState?.settingDrawerOpen}
          onCollapseChange={(o: boolean) => {
            setInitialState((pre) => ({ ...pre, settingDrawerOpen: !!o }));
          }}
          drawerProps={{
            onClose: () => {
              setInitialState((pre) => ({ ...pre, settingDrawerOpen: false }));
            },
            footer: (
              <ThemeDrawerFooter settings={initialState?.settings} setInitialState={setInitialState} />
            ),
          }}
          onSettingChange={(settings) => {
            setInitialState((preInitialState) => ({
              ...preInitialState,
              settings,
            }));
            // 主色/暗黑/紧凑立即同步到全局 ConfigProvider（不等点"保存主题"）
            syncThemeSettings(settings);
          }}
        />
        {/* 全局消息中心（右下角悬浮聊天框 + 未读红点）。
            放在壳层内（Umi Context 作用域中），useModel 才能取到 initialState；
            组件用 position:fixed，不受 DOM 位置影响。未登录时内部返回 null。 */}
        <FloatingMessageBox />
      </>
    );
  };

  // 设计器：全屏（返回门户按钮在页面内部）
  if (pathname.startsWith('/portal/design')) {
    return {
      layout: 'top',
      menuRender: false,
      headerRender: false,
      footerRender: false,
      // 设计器是配置类工具页，不需要后台水印干扰
      waterMarkProps: false,
    };
  }

  /**
   * 门户页（含系统首页 /welcome —— 它现在直接渲染 Portal/Home，见 config/routes.ts）。
   * 门户页与后台页**共用同一套 layout**，只在下面用少量覆盖项表达差异，
   * 避免出现"两套壳、两套菜单实现"导致入口间不一致、主题不生效、跳转时整体重建等问题。
   */
  const isPortalPage = pathname.startsWith('/portal') || pathname === '/welcome';

  return {
    // 顶部消息铃铛：全局未读红点（WS 实时更新），点击进入 /message 消息中心。
    // /message 路由由后端菜单驱动注册（见 formatRoutes），不在 config/routes.ts 静态声明。
    actionsRender: () => [
      <MessageBell key="message-bell" />,
      <AiAssistantEntry key="ai-assistant" />,
    ],
    // mix 布局下标题区由 headerTitleRender 渲染：在 Logo + 标题右侧挂门户小图标
    headerTitleRender: (logo, title) => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {logo}
        {title}
        <PortalAppLauncher align="left" />
      </div>
    ),
    avatarProps: {
      src: initialState?.currentUser?.avatar,
      title: initialState?.currentUser?.name || '用户',
      render: (_, avatarChildren) => {
        return <AvatarDropdown>{avatarChildren}</AvatarDropdown>;
      },
    },
    waterMarkProps: {
      height: 36,
      width: 115,
      content: 'qixian.cs',
      image:
        'https://gw.alipayobjects.com/zos/bmw-prod/59a18171-ae17-4fc5-93a0-2645f64a3aca.svg',
    },
    // 顶部导航栏：数据取自后端 /menu/top-menu + /menu/routes?topMenuId=xx，
    // 支持多级下拉、路由跳转，且已按角色/租户权限过滤。
    splitMenus: false,
    // 关键：pro-layout 的 TopNavHeader 里 `if (headerContentRender) return headerContentRender(...)`，
    // 会用它「完全替换」内置的顶部菜单(defaultDom)。TopNavMenu 在「顶部菜单布局(layout=top)」下
    // 因后端未配 top-menu、降级数据渲染异常而返回 null，导致 top 布局下顶部一个菜单都没有
    // （用户反馈"顶部菜单布局设置了没效果"）。top 布局必须让 ProLayout 用 menu.request 渲染
    // 内置横向菜单；mix/side 布局才用自定义 TopNavMenu 做顶部应用导航。
    headerContentRender: initialState?.settings?.layout === 'top'
      ? undefined
      : () => <TopNavMenu />,
    menu: {
      // ⚠️ 必须显式关掉菜单国际化（locale: false）。
      // 本页面的 ProLayout 来自 .umi/plugin-layout/Layout.tsx，它虽然传了
      // menu={{ locale: userConfig.locale }}，但 config/config.ts 的 layout.locale 只对
      // 「生成期」生效；运行期 app.tsx 导出的 layout() 返回值会以 {...runtimeConfig} 展开在
      // 其后，把 menu 整个覆盖成 { request } —— 于是 pro-components 里的
      //   · getPageTitleInfo： menu.locale !== false && currRouterData.locale → formatMessage('menu.<菜单名>')
      //   · renderItemLocal：   item.locale && menu?.locale !== false      → formatMessage('menu.<菜单名>')
      // 都会被触发，而 locale 语言包里根本没有 menu.* 这些 key（菜单名本身就是数据库中文名），
      // 控制台每页刷上百条 "[React Intl] Missing message: menu.xxx" 告警。
      // 置 false 后菜单名直接用数据库文案，不再走 intl 查找。
      locale: false,
      params: {
        userId: initialState?.currentUser?.userid,
      },
      // 左侧菜单唯一数据源（门户页与后台页共用，见 buildMenuData）：
      // 后端 /menu/routes 下发的原始菜单树，递归剔除「组件型菜单」
      // （category=2 && isComponent=1，如 Excel 预览 / 流程审批——它们只是路由载体，
      //  由 patchClientRoutes 负责注册，不应出现在侧边栏）。
      request: buildMenuData,
    },
    footerRender: () => <Footer />,
    onPageChange: () => {
      const { location } = history as typeof history & { location: { pathname: string } };
      if (!initialState?.currentUser && location.pathname !== loginPath && location.pathname !== '/prelogin') {
        // 带上 ?redirect=，登录后回到被拦截的页面（此前直接 push(loginPath) 把参数丢了）
        pushToLoginWithRedirect();
      }
    },
    bgLayoutImgList: [
      {
        src: 'https://mdn.alipayobjects.com/yuyan_qk0oxh/afts/img/D2LWSqNny4sAAAAAAAAAAAAAFl94AQBr',
        left: 85,
        bottom: 100,
        height: '303px',
      },
      {
        src: 'https://mdn.alipayobjects.com/yuyan_qk0oxh/afts/img/C2TWRpJpiC0AAAAAAAAAAAAAFl94AQBr',
        bottom: -68,
        right: -45,
        height: '303px',
      },
      {
        src: 'https://mdn.alipayobjects.com/yuyan_qk0oxh/afts/img/F6vSTbj8KpYAAAAAAAAAAAAAFl94AQBr',
        bottom: 0,
        left: 0,
        width: '331px',
      },
    ],
    links: isDev
      ? [
          <Link key="openapi" to="/umi/plugin/openapi" target="_blank">
            <LinkOutlined />
            <span>OpenAPI 文档</span>
          </Link>,
        ]
      : [],
          // Replace ProLayout's default ErrorBoundary with our offline-aware version,
    // so chunk load errors show friendly messages instead of "Something went wrong."
    ErrorBoundary,
    menuHeaderRender: undefined,
    // 主题抽屉（齿轮/主题设置）+ 全局消息悬浮框：门户页与后台页共用同一壳层
    childrenRender: renderShell,
    // ==================== 门户页覆盖项 ====================
    // 只表达"内容型首页"与"后台工作台"的差异，布局/菜单/主题/顶导航全部共用：
    //   · 不挂水印与背景图（首页是大块内容卡片，水印/装饰图会干扰阅读）
    //   · 内容区贴边（后台页保留 PageContainer 的默认间距）
    //   · 显式 logo（后台页用 ProLayout 默认 logo）
    ...(isPortalPage
      ? {
          waterMarkProps: false,
          bgLayoutImgList: [],
          contentStyle: { margin: 0 },
          logo: '/logo.svg',
        }
      : {}),
    // 用户主题（登录时由 getInitialState 从 user.themeSetting 合并而来）最后展开：
    // layout / navTheme / colorPrimary / 密度等对门户页与后台页同时生效，
    // 且不会因两壳 layout 不一致而在页面切换时触发 ProLayout 整体重建。
    ...initialState?.settings,
  };
};

export const request: RequestConfig = {
  ...errorConfig,
};
export function rootContainer(container: React.ReactNode) {
  return (
    <>
      <OfflineBanner />
      <ErrorBoundary>
        {/* 主题主色 Provider 必须在 ProLayout 外层，左侧菜单树/顶导航才会跟随主题设置变色 */}
        <ThemeTokenProvider>{container}</ThemeTokenProvider>
      </ErrorBoundary>
    </>
  );
}
