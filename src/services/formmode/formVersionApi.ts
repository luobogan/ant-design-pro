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

export interface FormVersion {
	id: string;
	formId: string;
	versionNo: number;
	versionLabel: string;
	changeType: 'CREATE' | 'UPDATE' | 'ROLLBACK' | 'MANUAL' | string;
	changeSummary: string;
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

async function unwrap<T>(promise: Promise<BladeResponse<T>>): Promise<T> {
	const response = await promise;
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

export function listFormVersionLogs(formId: string, current = 1, size = 20, action?: string) {
	return unwrap<PageResult<FormVersionLog>>(
		request(`${BASE}/logs/${formId}`, { method: 'GET', params: { current, size, action } }),
	);
}
