import { request } from '@umijs/max';

/**
 * 表单建模结构版本 API。
 *
 * 对应 blade-formmode 的 /form-structure-version 接口。
 * 雪花 ID 在后端 VO 中已序列化为字符串，前端无需担心精度丢失。
 */

const BASE = '/api/blade-formmode/form-structure-version';

interface BladeResponse<T> {
	code: number;
	data: T;
	msg: string;
	success: boolean;
}

export interface PageResult<T> {
	records: T[];
	current: number;
	size: number;
	total: number;
}

export interface FormFieldPropertyChange {
  property: string;
  propertyLabel: string;
  oldValue: string;
  newValue: string;
}

export interface FormFieldChange {
  fieldName: string;
  fieldLabel: string;
  changeType: 'added' | 'removed' | 'changed' | string;
  detailTable: number;
  changes: FormFieldPropertyChange[];
}

export interface FormVersion {
  id: string;
	formId: string;
	versionNo: number;
	versionLabel: string;
	changeType: 'CREATE' | 'UPDATE' | 'ROLLBACK' | 'MANUAL' | string;
  changeSummary: string;
  changedFields: FormFieldChange[];
  operatorId: string;
	operatorName: string;
	createTime: string;
}

export interface FormVersionLog {
	id: string;
	formId: string;
	versionId: string;
	versionNo: number;
	action: 'VERSION_CREATE' | 'ROLLBACK' | 'VIEW' | 'DIFF' | string;
	changeSummary: string;
	detailJson: string;
	operatorId: string;
	operatorName: string;
	createTime: string;
}

export interface FormVersionDiffEntry {
	section: string;
	key: string;
	field: string;
	oldValue: string;
	newValue: string;
	changeType: 'added' | 'removed' | 'changed';
}

export interface FormVersionDiff {
  fromVersionId: string;
	fromVersionNo: number;
	toVersionId: string;
	toVersionNo: number;
	addedCount: number;
	removedCount: number;
	changedCount: number;
	entries: FormVersionDiffEntry[];
}

export interface FormSnapshotInfo {
  snapshotFound: boolean;
  versionNo?: number;
  fieldNames: string[];
}

export interface FormVersionPreview {
  formId: string;
  baseVersionNo?: number;
  currentVersion?: number;
  nextVersionNo: number;
  fingerprint: string;
  baseFingerprint?: string;
  hasChanges: boolean;
  planHash: string;
  summary: string;
  fieldChanges: FormFieldChange[];
}

export interface FormVersionConfirmResult {
  formId: string;
  versionId?: string;
  versionNo?: number;
  created: boolean;
  fingerprint: string;
  summary: string;
  fieldChanges: FormFieldChange[];
  conflict: boolean;
  conflictMessage?: string;
}

async function unwrap<T>(promise: Promise<BladeResponse<T>>): Promise<T> {
	const response = await promise;
	if (!response || response.success === false || (response.code != null && response.code !== 200)) {
		throw new Error(response?.msg || '请求失败');
	}
	return response.data;
}

export function listFormVersions(formId: string, current = 1, size = 20) {
	return unwrap<PageResult<FormVersion>>(
		request(`${BASE}/list/${formId}`, { method: 'GET', params: { current, size } }),
	);
}

export function getFormVersion(versionId: string) {
	return unwrap<FormVersion>(request(`${BASE}/${versionId}`, { method: 'GET' }));
}

export function diffFormVersions(fromId: string, toId: string) {
	return unwrap<FormVersionDiff>(
		request(`${BASE}/diff`, { method: 'GET', params: { fromId, toId } }),
	);
}

export function rollbackFormVersion(versionId: string) {
	return unwrap<boolean>(request(`${BASE}/${versionId}/rollback`, { method: 'POST' }));
}

/**
 * 一次「保存表单设置」完成后统一捕获版本。
 * 逐字段保存时通过 skipVersion=true 抑制字段级捕获，最后调用本接口只生成一个版本。
 */
export function captureFormVersion(formId: string, summary?: string) {
	return unwrap<boolean>(
		request(`${BASE}/capture/${formId}`, {
			method: 'POST',
			params: summary ? { summary } : undefined,
		}),
	);
}

/**
 * 捕获预览（摘要锁）：只读返回字段变更方案、下一版本号与当前结构指纹。
 * 确认接口必须原样回传 fingerprint / nextVersionNo / planHash。
 */
export function previewFormVersion(formId: string, summary?: string) {
	return unwrap<FormVersionPreview>(
		request(`${BASE}/preview/${formId}`, {
			method: 'GET',
			params: summary ? { summary } : undefined,
		}),
	);
}

/**
 * 确认捕获（摘要锁）：服务端加锁重算，不一致返回 conflict=true 且不创建版本，需重新预览。
 */
export function confirmFormVersion(
	formId: string,
	params: {
		expectedFingerprint: string;
		expectedNextVersionNo: number;
		expectedPlanHash: string;
		summary?: string;
	},
) {
	return unwrap<FormVersionConfirmResult>(
		request(`${BASE}/confirm/${formId}`, {
			method: 'POST',
			params,
		}),
	);
}

export function listFormVersionLogs(formId: string, current = 1, size = 20, action?: string) {
	return unwrap<PageResult<FormVersionLog>>(
		request(`${BASE}/logs/${formId}`, { method: 'GET', params: { current, size, action } }),
	);
}

/**
 * 查询表单结构版本快照的字段清单（按版本回显裁剪字段用）。
 * snapshotFound=false 表示该版本无快照（存量/在途数据），调用方按当前结构渲染。
 */
export function getSnapshotInfo(formId: string, versionNo: number) {
	return unwrap<FormSnapshotInfo>(
		request(`${BASE}/snapshot-info/${formId}`, { method: 'GET', params: { versionNo } }),
	);
}
