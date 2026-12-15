import { request } from 'umi';

/**
 * 跨租户交换中心服务（对应后端 blade-system 的 blade-exchange 控制器）。
 * request 返回 R 包装（{ code, success, data, msg }），统一取 .data。
 */

// ExchangeController 在 blade-system 服务内（@RequestMapping("blade-exchange")），
// 网关路由前缀为 /blade-system，故经网关的完整路径是 /api/blade-system/blade-exchange。
const EXCHANGE = '/api/blade-system/blade-exchange';

export interface ExchangeAgreement {
  id?: string;
  agreementNo?: string;
  sourceTenant?: string;
  targetTenant?: string;
  resourceType?: string;
  resourceRef?: string;
  direction?: string;
  status?: number;
  idempotentKey?: string;
  approvalInstId?: string;
  remark?: string;
  createTime?: string;
}

export interface ExchangeRecord {
  id?: string;
  agreementId?: string;
  sourceTenant?: string;
  targetTenant?: string;
  resourceType?: string;
  resourceRef?: string;
  action?: string;
  status?: number;
  idMapping?: string;
  payload?: string;
  errorMsg?: string;
  retryCount?: number;
  traceId?: string;
  operatorId?: string;
  operatorType?: string;
  source?: string;
  createTime?: string;
}

export interface ExchangeLog {
  id?: string;
  recordId?: string;
  step?: string;
  fromStatus?: number;
  toStatus?: number;
  operatorId?: string;
  operatorType?: string;
  source?: string;
  traceId?: string;
  detail?: string;
  tenantId?: string;
  createTime?: string;
}

export async function listAgreements(params?: {
  sourceTenant?: string;
  targetTenant?: string;
  status?: number;
}): Promise<ExchangeAgreement[]> {
  const r: any = await request(`${EXCHANGE}/agreements`, { method: 'GET', params });
  return r?.data ?? [];
}

export async function listRecords(params?: {
  tenant?: string;
  agreementId?: string | number;
  status?: number;
}): Promise<ExchangeRecord[]> {
  const r: any = await request(`${EXCHANGE}/records`, { method: 'GET', params });
  return r?.data ?? [];
}

export async function listLogs(recordId: string | number): Promise<ExchangeLog[]> {
  const r: any = await request(`${EXCHANGE}/logs/${recordId}`, { method: 'GET' });
  return r?.data ?? [];
}

export async function trace(traceId: string): Promise<Record<string, any>[]> {
  const r: any = await request(`${EXCHANGE}/trace/${encodeURIComponent(traceId)}`, { method: 'GET' });
  return r?.data ?? [];
}
