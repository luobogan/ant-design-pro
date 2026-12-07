import { history } from '@@/core/history';
import type { RequestConfig, RequestOptions } from '@@/plugin-request/request';
import hash from 'hash.js';
// @ts-expect-error
import qs from 'qs';
import { getBasicAuth } from '@/utils/auth';
import {
  getAccessToken,
  getCaptchaKey,
  getTenantId,
  getToken,
  removeAll,
} from '@/utils/authority';
import Settings from '../config/defaultSettings';
import { message, notification } from 'antd';

/**
 * 判断错误是否为「登录态失效」（该清 token 跳登录页）。
 * 兼容三种形态：① checkStatus 抛的 error.name=401；② axios 原生 error.response.status=401；
 * ③ 后端 HTTP 200 + body code 401 挂在 error.response 上。
 *
 * ⚠️ 401 有两种来源，必须区分，否则会把「权限不足」误判为「登录失效」：
 *    · 网关 AuthFilter—— token 无效/过期：body 形如 {"msg":"缺失令牌,鉴权失败","code":401,"data":null}
 *      → 该清 token 跳登录页。
 *    · 后端 @PreAuth / SecureException —— 角色不匹配：body 形如
 *      {"code":401,"success":false,"data":{},"msg":"请求未授权"}
 *      → 重新登录也解决不了，只提示「无权限」，绝不能清 token，否则用户一点没权限的菜单就被踢出登录。
 */
export function isAuthError(error: any): boolean {
  const is401 =
    error?.name === 401 ||
    error?.response?.status === 401 ||
    error?.response?.data?.code === 401 ||
    error?.code === 401;
  if (!is401) return false;

  const body = error?.response?.data ?? error?.data ?? error;
  const msg = String(body?.msg || body?.message || error?.msg || '');
  // 后端业务权限 401：带 success:false / data:{}，或 msg 为「请求未授权」→ 不是登录失效
  const isBizPermission401 =
    body?.success === false || msg.includes('请求未授权');
  return !isBizPermission401;
}

// 后端状态码消息映射
const codeMessage: Record<number, string> = {
  200: '服务器成功返回请求的数据。',
  201: '新建或修改数据成功。',
  202: '一个请求已经进入后台排队（异步任务）。',
  204: '删除数据成功。',
  400: '发出的请求有错误，服务器没有进行新建或修改数据的操作。',
  401: '用户没有权限（令牌、用户名、密码错误）。',
  403: '用户得到授权，但是访问是被禁止的。',
  404: '发出的请求针对的是不存在的记录，服务器没有进行操作。',
  406: '请求的格式不可得。',
  410: '请求的资源被永久删除，且不会再得到的。',
  422: '当创建一个对象时，发生一个验证错误。',
  500: '服务器发生错误，请检查服务器。',
  502: '网关错误。',
  503: '服务不可用，服务器暂时过载或维护。',
  504: '网关超时。',
};

/**
 * 保存表单数据到 sessionStorage
 * 用于会话超时时保存用户提交的数据，以便登录后恢复
 */
const saveFormData = (config: RequestOptions) => {
  if (
    config.method === 'POST' ||
    config.method === 'PUT' ||
    config.method === 'DELETE'
  ) {
    const requestData = config.body || config.data;
    if (
      requestData &&
      typeof requestData === 'object' &&
      !(requestData instanceof FormData)
    ) {
      const formDataKey = 'blade_pending_form_data';
      const formData = {
        url: config.url,
        method: config.method,
        data: requestData,
        timestamp: Date.now(),
      };
      sessionStorage.setItem(formDataKey, JSON.stringify(formData));
      console.log('保存表单数据到 sessionStorage:', formData);
    }
  }
};

/**
 * 清除保存的表单数据
 */
export const clearFormData = () => {
  sessionStorage.removeItem('blade_pending_form_data');
};

/**
 * 恢复保存的表单数据
 */
export const getSavedFormData = () => {
  const formDataKey = 'blade_pending_form_data';
  const formDataStr = sessionStorage.getItem(formDataKey);
  if (formDataStr) {
    try {
      const formData = JSON.parse(formDataStr);
      // 检查数据是否过期（30分钟内有效）
      const isValid = Date.now() - formData.timestamp < 30 * 60 * 1000;
      if (isValid) {
        console.log('恢复保存的表单数据:', formData);
        return formData;
      } else {
        sessionStorage.removeItem(formDataKey);
      }
    } catch (e) {
      console.error('解析保存的表单数据失败:', e);
      sessionStorage.removeItem(formDataKey);
    }
  }
  return null;
};

/**
 * 检查响应状态
 */
const checkStatus = (response: any) => {
  // 处理 401 未授权状态码
  if (response.status === 401) {
    console.error('认证失败，会话已过期:', response.url);
    const errortext = codeMessage[401] || response.statusText;
    const error = new Error(errortext);
    error.name = 401;
    (error as any).response = response;
    throw error;
  }

// 错误处理方案： 错误类型
enum ErrorShowType {
  SILENT = 0,
  WARN_MESSAGE = 1,
  ERROR_MESSAGE = 2,
  NOTIFICATION = 3,
  REDIRECT = 9,
}
// 与后端约定的响应数据格式
interface ResponseStructure {
  success: boolean;
  data: unknown;
  errorCode?: number;
  errorMessage?: string;
  showType?: ErrorShowType;
}
  if (
    (response.status >= 200 && response.status < 300) ||
    // 针对于要显示后端返回自定义详细信息的status, 配置跳过
    response.status === 400 ||
    response.status === 500
  ) {
    return response;
  }
  const errortext = codeMessage[response.status] || response.statusText;
  console.error(`请求错误 ${response.status}: ${response.url}`, errortext);
  const error = new Error(errortext);
  error.name = response.status;
  (error as any).response = response;
  throw error;
};

/**
 * 检查服务器返回码
 */
const checkServerCode = (response: any) => {
  if (response.code >= 200 && response.code < 300) {
    return response;
  }
  if (response.code === 400) {
    console.error(response.msg || codeMessage[response.code]);
  } else if (response.code === 401) {
    if (window.location.pathname === '/user/login') return false;
    console.error(response.msg || codeMessage[response.code]);
    removeAll();
    history.push('/user/login');
  } else if (response.code === 404) {
    console.error(response.msg || codeMessage[response.code]);
  } else if (response.code === 500) {
    console.error(response.msg || codeMessage[response.code]);
  }
  return response;
};

/**
 * 缓存响应数据
 */
const cachedSave = (response: any, hashcode: string) => {
  /**
   * Clone a response data and store it in sessionStorage
   * Does not support data other than json, Cache only json
   */
  // 安全地获取 Content-Type，处理 headers 可能不是对象的情况
  let contentType = '';
  if (response.headers) {
    if (typeof response.headers.get === 'function') {
      // 标准的 Response 对象
      contentType = response.headers.get('Content-Type') || '';
    } else if (typeof response.headers === 'object') {
      // 普通对象类型的 headers
      contentType =
        response.headers['Content-Type'] ||
        response.headers['content-type'] ||
        '';
    }
  }

  if (contentType?.match(/application\/json/i)) {
    // 只有当 response.clone 方法存在时才执行
    if (typeof response.clone === 'function') {
      // All data is saved as text
      response
        .clone()
        .text()
        .then((content: string) => {
          sessionStorage.setItem(hashcode, content);
          sessionStorage.setItem(
            `${hashcode}:timestamp`,
            Date.now().toString(),
          );
        })
        .catch((error: any) => {
          console.warn('缓存响应数据失败:', error);
        });
    }
  }
  return response;
};

/**
 * @name 请求错误配置
 * 它基于 axios 和 ahooks 的 useRequest 提供了一套统一的网络请求和错误处理方案。
 * @doc https://umijs.org/docs/max/request#配置
 */
export const errorConfig: RequestConfig = {
  // 错误处理： umi@3 的错误处理方案。
  errorConfig: {
    // 错误抛出
    errorThrower: (res) => {
      const { success, data, errorCode, errorMessage, errorMsg, msg, showType } = res as any;
      if (!success) {
        // 后端 R.fail 的提示字段是 `msg`；这里必须兼容读取，否则会抛出 message 为空的
        // Error → 用户只看到空白/无意义的提示，看不到真正原因（如必填缺失字段）。
        const text = errorMessage || errorMsg || msg || '请求失败！';
        const error: any = new Error(text);
        error.name = 'BizError';
        error.msg = text;
        error.info = { errorCode, errorMessage: text, showType, data };
        throw error; // 抛出自制的错误
      }
    },
    // 错误接收及处理
    errorHandler: (error: any, opts: any) => {
      // ① 先把后端业务提示挂到 error 上（供上层 try-catch 读取），与是否弹全局提示无关：
      //    否则调用方声明了 skipErrorHandler 时，上层只能拿到 axios 的
      //    「Request failed with status code 400」，看不到真正的业务原因（如必填缺失字段）。
      if (error?.response) {
        // error.response 有两种形态：① 真正的 axios 响应（body 在 .data）；② 业务代码抛错时挂的响应体本体
        const resp: any = error.response;
        const inner: any = resp?.data;
        const bizMsg: string | undefined =
          (inner && typeof inner !== 'string'
            ? inner.msg || inner.message || inner.errorMessage
            : undefined) ||
          resp?.msg ||
          resp?.message ||
          resp?.errorMessage;
        if (bizMsg && !error.msg) {
          error.msg = bizMsg;
          error.message = bizMsg;
        }
      }
      // ② 调用方声明「自行处理错误」→ 不弹全局提示（避免与页面内的提示重复弹两条一样的）
      if (opts?.skipErrorHandler) throw error;
      // 网关 HTTP 401（token 失效/过期）：checkStatus 抛出的错误会落到这里，
      // 原逻辑只弹提示、不跳转，导致空闲过期后页面卡死。补上「清空登录态 + 跳登录页」，
      // 与业务 401（responseInterceptor 内）口径一致。skipErrorHandler 已在上面 return。
      if (isAuthError(error)) {
        const errorMsg = error.msg || codeMessage[401];
        console.error('认证失败（网关 401），跳转登录页:', errorMsg);
        message.error(errorMsg);
        removeAll();
        if (window.location.pathname !== '/user/login') {
          history.push('/user/login');
        }
        return;
      }
      // 我们的 errorThrower 抛出的错误。
      if (error.name === 'BizError') {
        const errorInfo: ResponseStructure | undefined = error.info;
        if (errorInfo) {
          const { errorCode } = errorInfo;
          // 兼容后端 R.fail 的 `msg` 字段；再兜底用 error.message，避免弹出空白提示
          const errorMessage: string =
            (errorInfo as any).errorMessage || error.message || (error as any).msg || '请求失败';
          switch (errorInfo.showType) {
            case ErrorShowType.SILENT:
              // do nothing
              break;
            case ErrorShowType.WARN_MESSAGE:
              message.warning(errorMessage);
              break;
            case ErrorShowType.ERROR_MESSAGE:
              message.error(errorMessage);
              break;
            case ErrorShowType.NOTIFICATION:
              notification.open({
                title: errorCode,
                description: errorMessage,
              });
              break;
            case ErrorShowType.REDIRECT:
              window.location.href = '/user/login';
              break;
            default:
              message.error(errorMessage);
          }
        }
      } else if (error.response) {
        // Axios 错误：业务提示已在 ① 统一提取到 error.msg，这里优先展示它，
        // 否则退化为通用 `Response status:xxx`（避免用户只看到 400、不知道到底哪里错了）。
        const bizMsg: string | undefined = error.msg;
        if (bizMsg) {
          message.error(bizMsg);
        } else {
          const resp: any = error.response;
          message.error(
            resp?.status ? `Response status:${resp.status}` : error.message || '请求失败，请重试',
          );
        }
      } else if (error.request) {
        // 请求已经成功发起，但没有收到响应
        // \`error.request\` 在浏览器中是 XMLHttpRequest 的实例，
        // 而在node.js中是 http.ClientRequest 的实例
        message.error('None response! Please retry.');
      } else {
        // 发送请求时出了点问题
        message.error('Request error, please retry.');
      }
    },
  },

  // 请求拦截器
  // 错误处理配置
  requestInterceptors: [
    (config: RequestOptions) => {
      // 确保有 headers 对象
      if (!config.headers) {
        config.headers = {};
      }

      // 验证码接口不需要认证
      const isCaptchaApi = config.url?.includes('/captcha');

      // 添加 Basic Auth 头（排除验证码接口）
      if (!isCaptchaApi) {
        config.headers.Authorization = getBasicAuth();
      }

      // 日志：记录所有请求的认证信息
      console.log('=== 请求认证信息 ===');
      console.log('请求 URL:', config.url);
      console.log('是否有 Token:', !!getToken());
      console.log('Basic Auth:', getBasicAuth());
      console.log('Blade-Auth Token:', getToken());

      // Token 鉴权 -优先使用 getToken() 获取的 token
      // 登录后存储的 token 会被用于后续请求
      const token = getToken();
      console.log('请求拦截器 - 当前token:', token);
      console.log('请求拦截器 - localStorage中的所有token相关数据:', {
        'sword-token': token,
        'sword-access-token': getAccessToken(),
      });

      // 添加 Blade-Auth Token 头
      // 后端要求使用 bearer token 格式，格式为: "bearer <token>" (小写)
      // 注意：请求头名称必须是 'blade-auth'（小写），与后端保持一致
      if (token) {
        // 检查是否已经包含 bearer 或 crypto 前缀（不区分大小写）
        const lowerToken = token.toLowerCase();
        if (
          !lowerToken.startsWith('bearer ') &&
          !lowerToken.startsWith('crypto ')
        ) {
          config.headers['blade-auth'] = `bearer ${token}`; // 使用小写 'bearer ' 和 'blade-auth'
        } else {
          config.headers['blade-auth'] = token;
        }
        console.log(
          '已添加 blade-auth Token:',
          `${config.headers['blade-auth'].substring(0, 30)}...`,
        );
      } else {
        console.warn('未找到 Token，请求可能无法通过认证');
      }

      // 添加租户 ID 头
      const tenantId = getTenantId();
      if (tenantId) {
        config.headers['Tenant-Id'] = tenantId;
        console.log('已添加 Tenant-Id:', tenantId);
      } else {
        console.warn('未找到租户 ID，使用默认值');
        config.headers['Tenant-Id'] = '000000'; // 默认租户 ID
      }

      // 处理请求体
      if (
        config.method === 'POST' ||
        config.method === 'PUT' ||
        config.method === 'DELETE'
      ) {
        let requestData = config.body || config.data;

        // 保存表单数据到 sessionStorage（在序列化之前保存原始数据）
        if (
          requestData &&
          typeof requestData === 'object' &&
          !(requestData instanceof FormData)
        ) {
          saveFormData(config);
        }

        if (
          requestData &&
          typeof requestData === 'object' &&
          !(requestData instanceof FormData)
        ) {
          // 如果是 application/x-www-form-urlencoded 格式,将对象转换为 URL 编码字符串
          if (
            config.headers['Content-Type'] ===
            'application/x-www-form-urlencoded'
          ) {
            const encodedData = qs.stringify(requestData);
            console.log('URL编码前的数据:', requestData);
            console.log('URL编码后的数据:', encodedData);
            config.data = encodedData;
            if (config.body) delete config.body;
          } else {
            // 默认使用 JSON 格式
            // 手动序列化JSON，确保格式正确
            let jsonString: string;
            try {
              jsonString = JSON.stringify(requestData);
              console.log('JSON 序列化成功，数据长度:', jsonString.length);
              console.log('JSON 数据预览 (前500字符):', jsonString.substring(0, 500));
            } catch (error) {
              console.error('JSON 序列化失败:', error);
              console.error('数据内容:', requestData);
              throw new Error('数据格式错误，无法序列化为 JSON');
            }

            config.headers = {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              ...config.headers,
            };

            // 确保数据被正确设置为 data
            config.data = jsonString;
            if (config.body) delete config.body;
          }
        }
      }

      // 添加验证码相关的 headers（如果存在）
      if (config.url?.includes('/blade-auth/token') && Settings.captchaMode) {
        const captchaKey = getCaptchaKey();
        console.log('验证码Key:', captchaKey);
        if (captchaKey) {
          config.headers['Captcha-Key'] = captchaKey;
        }
      }

      console.log('最终请求配置:', {
        url: config.url,
        method: config.method,
        headers: config.headers,
        data: config.data,
      });

      // 调试：检查富文本内容
      if (config.url?.includes('/products') && (config.method === 'POST' || config.method === 'PUT')) {
        try {
          const requestData = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
          if (requestData?.detailDescription) {
            console.log('=== 富文本内容调试 ===');
            console.log('发送的 detailDescription 类型:', typeof requestData.detailDescription);
            console.log('发送的 detailDescription 长度:', requestData.detailDescription.length);
            console.log('发送的 detailDescription 前200字符:', requestData.detailDescription.substring(0, 200));
            console.log('发送的 detailDescription 是否包含 <html:', requestData.detailDescription.includes('<html'));
            console.log('发送的 detailDescription 是否包含 <body:', requestData.detailDescription.includes('<body'));
            console.log('发送的 detailDescription 是否包含 <p:', requestData.detailDescription.includes('<p'));
            console.log('发送的 detailDescription 是否包含 <div:', requestData.detailDescription.includes('<div'));
          }
        } catch (e) {
          console.warn('解析请求数据失败:', e);
        }
      }

      return config;
    },
  ],

  // 响应拦截器
  responseInterceptors: [],
  responseInterceptors: [
    (response: any) => {
      console.log('响应拦截器 - 原始响应:', {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        data: response.data,
        url: response.config?.url,
      });

      // 检查HTTP状态码
      checkStatus(response);

      // 缓存响应数据
      if (response.config?.expirys !== false) {
        const fingerprint =
          response.config.url +
          (response.config.data ? JSON.stringify(response.config.data) : '');
        const hashcode = hash.sha256().update(fingerprint).digest('hex');
        cachedSave(response, hashcode);
      }

      // 拦截响应数据，进行个性化处理。
      // response 在不同环境下可能是：① umi 包装对象 { data: ApiResponse, status, ... }；
      // ② ApiResponse 本体（getResponse=false 时 request() 直接返回 body）。
      // 统一取出真正的 ApiResponse（含 code/success/data/msg），否则后续 `data.code` /
      // `data.success` 判断会落到内层 payload 上而全部失效，后端 success:false 会被当成功吞掉。
      const api =
        response && typeof response === 'object' && !Array.isArray(response) && 'code' in response
          ? response
          : response?.data ?? response;
      const data = api;

      console.log('响应拦截器 - 解析后的数据:', data);

      // 调试：检查富文本内容
      if (data?.data?.detailDescription) {
        console.log('=== 响应富文本内容调试 ===');
        console.log('返回的 detailDescription 类型:', typeof data.data.detailDescription);
        console.log('返回的 detailDescription 长度:', data.data.detailDescription.length);
        console.log('返回的 detailDescription 前200字符:', data.data.detailDescription.substring(0, 200));
        console.log('返回的 detailDescription 是否包含 <html:', data.data.detailDescription.includes('<html'));
        console.log('返回的 detailDescription 是否包含 <body:', data.data.detailDescription.includes('<body'));
        console.log('返回的 detailDescription 是否包含 <p:', data.data.detailDescription.includes('<p'));
        console.log('返回的 detailDescription 是否包含 <div:', data.data.detailDescription.includes('<div'));
      }

      // 处理后端业务状态码
      if (data?.code !== undefined) {
        // 特殊处理401错误，清除认证信息并跳转到登录页
        if (data.code === 401) {
          // 名字反查等 skipErrorHandler 请求自行兜错，不再连坐清空会话、跳登录
          if (!response.config?.skipErrorHandler) {
            const errorMsg = data.msg || codeMessage[401];
            console.error('认证失败:', errorMsg);
            message.error(errorMsg);
            removeAll();
            if (window.location.pathname !== '/user/login') {
              history.push('/user/login');
            }
          }
        } else if (data.code === 400) {
          // 检查是否是"商品已上架，编辑需要二次确认"异常
          if (data.msg?.includes('商品已上架，编辑需要二次确认')) {
            console.error('商品已上架异常:', data.msg);
            const error = new Error(data.msg);
            error.name = 'ProductAlreadyOnShelf';
            (error as any).response = data;
            throw error;
          }
          checkServerCode(data);
        } else {
          checkServerCode(data);
        }
      }

      // 处理 success 字段（兼容其他后端格式）
      if (data?.success !== undefined) {
        if (data.success === false) {
          const errorMsg = data.message || data.errorMessage || data.msg || '请求失败！';
          console.error(errorMsg);
          // 显示错误消息
          message.error(errorMsg);
          // 特殊处理401未授权错误
          if (data.message?.includes('未授权') || data.msg?.includes('未授权')) {
            // skipErrorHandler 的请求不连坐登出
            if (!response.config?.skipErrorHandler) {
              console.error('认证失败:', errorMsg);
              removeAll();
              if (window.location.pathname !== '/user/login') {
                history.push('/user/login');
              }
            }
          }
          // 抛出异常，让前端的 try-catch 可以捕获
          const error = new Error(errorMsg);
          (error as any).response = data;
          throw error;
        }
      }

      // 保持返回 umi 原始 response（全站既有代码均按此形态编写，改动会影响所有未适配的页面）。
      // 注意：request() 的返回形态在不同环境下可能为「载荷本身 / {data:载荷} / {data:{data:载荷}}」，
      // 因此业务侧取值请统一使用 utils/utils.ts 的 pickPayload()，不要直接写 res.data。
      return response;
    },
  ],

  // 错误处理
  errorHandler: (error: any) => {
    console.error('请求错误:', error);

    // 处理 401 认证失败
    if (error.name === 401 || error.response?.status === 401) {
      const errorMsg = codeMessage[401] || '认证失败，请重新登录';
      console.error('会话已过期，跳转到登录页');
      // 显示错误消息
      message.error(errorMsg);
      // 清除所有登录信息
      removeAll();
      // 跳转到登录页
      if (window.location.pathname !== '/user/login') {
        history.push('/user/login');
      }
      return Promise.reject(error);
    }

    // 其他错误
    const { response } = error;
    if (response && response.data) {
      const { status, statusText } = response;
      // 优先展示后端 body 的业务 msg（如必填缺失字段），无则退化为通用状态码文案
      const respData: any = response.data;
      const bizMsg: string | undefined =
        (typeof respData === 'string' ? undefined : respData?.msg) ||
        respData?.message ||
        respData?.errorMessage;
      const errortext = bizMsg || codeMessage[status] || statusText;
      console.error(`请求错误 ${status}: ${errortext}`);
      // 显示错误消息
      message.error(errortext);
    } else {
      const errorMsg = error.message || '请求失败，请重试';
      console.error('请求失败:', errorMsg);
      // 显示错误消息
      message.error(errorMsg);
    }

    return Promise.reject(error);
  },
};
