import { request } from '@umijs/max';
import { getTenantId, getToken } from '@/utils/authority';
import type {
  BladeResponse,
  FileStorageConfig,
  FileUploadResult,
  UploadFileOptions,
} from './typings';

export type { BladeResponse, FileStorageConfig, FileUploadResult, UploadFileOptions };

/** 浏览器 img/a 无法携带 Blade-Auth/Tenant-Id，富文本资源块用 fetch + blob 访问。 */
export async function fetchAuthenticatedFileBlob(url: string): Promise<{ blob: Blob; contentType: string }> {
  const res = await fetch(url, {
    headers: {
      Authorization: 'Basic c2FiZXI6c2FiZXJfc2VjcmV0',
      'Blade-Auth': `bearer ${getToken() || ''}`,
      'Tenant-Id': getTenantId() || '000000',
    },
  });
  if (!res.ok) throw new Error(`文件访问失败：${res.status}`);
  const blob = await res.blob();
  return { blob, contentType: res.headers.get('Content-Type') || blob.type || '' };
}

export async function fetchAuthenticatedFileBlobUrl(url: string): Promise<string> {
  const { blob } = await fetchAuthenticatedFileBlob(url);
  return URL.createObjectURL(blob);
}

/** 下载资源块附件：走鉴权 fetch，再触发浏览器下载。 */
export async function downloadAuthenticatedFile(url: string, filename?: string): Promise<void> {
  const href = await fetchAuthenticatedFileBlobUrl(url);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename || url.split('/').pop() || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 30000);
}

/** 把富文本里的鉴权资源 URL 加载成浏览器可显示的 blob URL。 */
export function hydrateAuthenticatedImages(root: HTMLElement | null): void {
  if (!root) return;
  root.querySelectorAll<HTMLImageElement>('img[data-auth-src]').forEach((img) => {
    const authSrc = img.dataset.authSrc;
    if (!authSrc || img.dataset.authLoaded) return;
    img.dataset.authLoaded = '1';
    fetchAuthenticatedFileBlobUrl(authSrc).then((blobUrl) => {
      img.src = blobUrl;
      img.dataset.authBlob = blobUrl;
    }).catch(() => {
      delete img.dataset.authLoaded;
    });
  });
}

/** 富文本保存前把 blob URL 还原为稳定资源 URL，避免临时地址落库。 */
export function serializeAuthenticatedHtml(root: HTMLElement | null): string {
  if (!root) return '';
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll<HTMLElement>('[data-auth-src]').forEach((el) => {
    const authSrc = el.dataset.authSrc;
    if (!authSrc) return;
    if (el.tagName === 'IMG') (el as HTMLImageElement).setAttribute('src', authSrc);
    if (el.tagName === 'A') (el as HTMLAnchorElement).setAttribute('href', authSrc);
    delete el.dataset.authLoaded;
    delete el.dataset.authBlob;
  });
  return clone.innerHTML;
}

/** 附件链接点击跳文档预览；正文图片只内嵌显示，不接管点击。 */
export function bindAuthenticatedDownloads(root: HTMLElement | null): () => void {
  if (!root) return () => undefined;
  const onClick = (e: MouseEvent) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('a[data-auth-src]');
    if (!target) return;
    const url = target.dataset.authSrc;
    // 历史正文里的 /file/download 链接也改为打开文档预览，避免直接下载。
    const fileId = url ? fileIdFromDownloadUrl(url) : null;
    if (!fileId) return;
    e.preventDefault();
    e.stopPropagation();
    const previewUrl = buildResourcePreviewUrl(fileId, target.textContent?.trim() || undefined);
    window.open(previewUrl, '_blank', 'noopener,noreferrer');
  };
  root.addEventListener('click', onClick, true);
  return () => root.removeEventListener('click', onClick, true);
}

/**
 * 通用文件服务（后端 blade-file，各业务服务同构暴露 /file/**）
 *
 * - 默认走 blade-resource（统一文件服务）；
 * - 业务内上传可显式传 service（如 blade-mall / blade-doc / blade-workflow / blade-portal）；
 * - 上传统一使用原生 fetch + FormData（umi request 无 multipart 封装）。
 */
export const DEFAULT_FILE_SERVICE = 'blade-resource';

const apiBase = (service: string) => `/api/${service}`;

/** 统一的文件下载地址（任意服务均可按 fileId 下载） */
export const buildDownloadUrl = (fileId: number | string, service: string = DEFAULT_FILE_SERVICE) =>
  `${apiBase(service)}/file/download/${fileId}`;

/** 统一的外链地址（OSS 场景） */
export const buildLinkUrl = (fileId: number | string, service: string = DEFAULT_FILE_SERVICE) =>
  `${apiBase(service)}/file/link/${fileId}`;

/** 通用文件在文档引擎中的只读预览入口（上传仍走 resource）。 */
export const buildResourcePreviewUrl = (fileId: number | string, fileName?: string) => {
  const params = new URLSearchParams({
    source: 'resource',
    fileId: String(fileId),
    mode: 'view',
    editor: 'auto',
  });
  if (fileName) params.set('fileName', fileName);
  return `/docengine/editor?${params.toString()}`;
};

/** 从资源下载/预览 URL 中提取 fileId，兼容历史富文本资源块和新的 doc 预览链接。 */
export const fileIdFromDownloadUrl = (url: string): string | null => {
  const direct = url.match(/\/file\/download\/(\d+)/);
  if (direct) return direct[1];
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.pathname === '/docengine/editor' && parsed.searchParams.get('source') === 'resource') {
      return parsed.searchParams.get('fileId');
    }
  } catch {
    /* ignore */
  }
  return null;
};

/**
 * 读取上传能力配置：默认压缩/加密、是否允许切换存储方式、OSS 是否可用
 */
export async function getFileConfig(
  service: string = DEFAULT_FILE_SERVICE,
): Promise<FileStorageConfig | undefined> {
  try {
    const response = await request<BladeResponse<FileStorageConfig>>(
      `${apiBase(service)}/file/config`,
      { method: 'GET' },
    );
    return response?.data;
  } catch (e) {
    return undefined;
  }
}

/**
 * 上传文件（统一上传组件）
 *
 * @param file    待上传文件
 * @param options 可选项：压缩（needZip）/ 加密（needEncrypt）/ 存储方式（storage）
 * @param service 目标服务（默认统一文件服务）
 */
export async function uploadFile(
  file: File,
  options: UploadFileOptions = {},
  service: string = DEFAULT_FILE_SERVICE,
): Promise<FileUploadResult | undefined> {
  const form = new FormData();
  form.append('file', file);
  if (options.dir) form.append('dir', options.dir);
  if (options.needZip !== undefined) form.append('needZip', String(options.needZip));
  if (options.needEncrypt !== undefined) form.append('needEncrypt', String(options.needEncrypt));
  if (options.storage) form.append('storage', options.storage);
  if (options.comefrom) form.append('comefrom', options.comefrom);

  const token = getToken() || '';
  const tenantId = getTenantId() || '000000';
  const res = await fetch(`${apiBase(service)}/file/upload`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic c2FiZXI6c2FiZXJfc2VjcmV0',
      'Blade-Auth': `bearer ${token}`,
      'Tenant-Id': tenantId,
    },
    body: form,
  });
  const json: BladeResponse<FileUploadResult> = await res.json();
  if (json && json.success && json.data) {
    return json.data;
  }
  throw new Error(json?.msg || '文件上传失败');
}

/**
 * 删除附件
 */
export async function deleteFile(
  fileId: number | string,
  service: string = DEFAULT_FILE_SERVICE,
): Promise<boolean> {
  const response = await request<BladeResponse<boolean>>(`${apiBase(service)}/file/delete/${fileId}`, {
    method: 'POST',
  });
  return !!response?.data;
}

/**
 * 归一化后端返回的附件地址
 *
 * 后端统一返回服务内相对路径（如 /file/download/123），这里补齐服务前缀，
 * 使其在浏览器侧可直接访问（OSS 场景返回的是完整外链，原样透传）。
 */
export function resolveFileUrl(
  url: string | undefined,
  fileId?: number | string,
  service: string = DEFAULT_FILE_SERVICE,
): string {
  if (!url) {
    return fileId !== undefined && fileId !== null ? buildDownloadUrl(fileId, service) : '';
  }
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  if (url.startsWith('/api/')) {
    return url;
  }
  if (url.startsWith('/file/')) {
    return `${apiBase(service)}${url}`;
  }
  return url;
}
/**
 * 业务兼容：按旧结构返回上传结果（id/url/filename/filesize/isZip）
 */
export function toLegacyUploadResult(
  result: FileUploadResult,
  service: string = DEFAULT_FILE_SERVICE,
) {
  return {
    id: result.id,
    url: result.url || buildDownloadUrl(result.id, service),
    filename: result.filename,
    filesize: result.filesize,
    iszip: result.isZip ? 1 : 0,
    isEncrypt: !!result.isEncrypt,
    storage: result.storage,
  };
}