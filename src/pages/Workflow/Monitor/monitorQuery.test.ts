import { describe, expect, it } from 'vitest';
import {
  applyQuickView,
  clearMonitorFormFilters,
  deriveQuickView,
  formValuesToApiParams,
  hasActiveMonitorFilter,
  loadErrorKind,
  normalizeFormValues,
  parseMonitorQuery,
  queryFromRequestParams,
  serializeMonitorQuery,
  toFormInitialValues,
  toggleAnomalyType,
} from './monitorQuery';

describe('parseMonitorQuery', () => {
  it('空 query 使用默认值', () => {
    expect(parseMonitorQuery('')).toEqual({
      current: 1,
      pageSize: 20,
      mode: 'pagination',
    });
  });

  it('解析分页、模式、数组和时间范围', () => {
    const query = parseMonitorQuery(
      'current=3&pageSize=50&mode=virtual&keyword=%E8%AF%B7%E5%81%87&statuses=0%2C4&anomalyTypes=1%2C2&overdue=true&isTest=1&beginTime=2026-12-01&endTime=2026-12-13',
    );
    expect(query.current).toBe(3);
    expect(query.pageSize).toBe(50);
    expect(query.mode).toBe('virtual');
    expect(query.keyword).toBe('请假');
    expect(query.statuses).toEqual(['0', '4']);
    expect(query.anomalyTypes).toEqual([1, 2]);
    expect(query.overdue).toBe(true);
    expect(query.isTest).toBe(1);
    expect(query.beginTime).toBe('2026-12-01');
    expect(query.endTime).toBe('2026-12-13');
  });

  it('兼容旧字段名', () => {
    const query = parseMonitorQuery('title=abc&status=0&urgency=2&anomalyTypesFilter=3&isTestFilter=1');
    expect(query.keyword).toBe('abc');
    expect(query.statuses).toEqual(['0']);
    expect(query.urgent).toBe(2);
    expect(query.anomalyTypes).toEqual([3]);
    expect(query.isTest).toBe(1);
  });
});

describe('serializeMonitorQuery', () => {
  it('默认值不写入 URL', () => {
    expect(serializeMonitorQuery({ current: 1, pageSize: 20, mode: 'pagination' })).toBe('');
  });

  it('序列化后再次解析结果一致', () => {
    const original = parseMonitorQuery(
      'current=2&pageSize=50&mode=virtual&keyword=abc&statuses=0&anomalyTypes=1%2C2%2C3&overdue=true&isTest=1&beginTime=A&endTime=B',
    );
    const serialized = serializeMonitorQuery(original);
    expect(parseMonitorQuery(serialized)).toEqual(original);
  });
});

describe('queryFromRequestParams', () => {
  it('兼容 ProTable transform 前后的字段名', () => {
    const query = queryFromRequestParams(
      {
        current: 2,
        pageSize: 10,
        title: 'abc',
        status: 0,
        urgency: 1,
        overdueFilter: 'true',
        anomalyTypesFilter: '1,2',
        isTestFilter: 0,
      },
      'virtual',
    );
    expect(query).toEqual({
      current: 2,
      pageSize: 10,
      mode: 'virtual',
      keyword: 'abc',
      statuses: ['0'],
      urgent: 1,
      overdue: true,
      anomalyTypes: [1, 2],
      isTest: 0,
    });
  });

  it('映射到 ProTable 表单初值', () => {
    const query = parseMonitorQuery('keyword=abc&statuses=0&overdue=true&anomalyTypes=1%2C2&isTest=1&beginTime=A&endTime=B');
    expect(toFormInitialValues(query)).toEqual({
      title: 'abc',
      status: '0',
      overdueFilter: 'true',
      anomalyTypesFilter: [1, 2],
      isTestFilter: 1,
      timeRange: ['A', 'B'],
    });
  });
});

describe('快捷筛选视图', () => {
  it('派生单选快捷视图', () => {
    expect(deriveQuickView(parseMonitorQuery(''))).toBe('ALL');
    expect(deriveQuickView(parseMonitorQuery('statuses=0'))).toBe('RUNNING');
    expect(deriveQuickView(parseMonitorQuery('overdue=true'))).toBe('OVERDUE');
    expect(deriveQuickView(parseMonitorQuery('anomalyTypes=1%2C2%2C3'))).toBe('ANOMALY');
    expect(deriveQuickView(parseMonitorQuery('isTest=1'))).toBe('TEST');
  });

  it('异常类型子集和组合条件派生为自定义', () => {
    expect(deriveQuickView(parseMonitorQuery('anomalyTypes=1%2C2'))).toBe('CUSTOM');
    expect(deriveQuickView(parseMonitorQuery('statuses=0&overdue=true'))).toBe('CUSTOM');
  });

  it('应用快捷视图时清空其他快捷字段', () => {
    const base = { status: 4, overdueFilter: 'true', anomalyTypesFilter: [1], isTestFilter: 1, keyword: 'abc' };
    expect(applyQuickView(base, 'RUNNING')).toMatchObject({
      status: 0,
      overdueFilter: undefined,
      anomalyTypesFilter: undefined,
      isTestFilter: undefined,
      keyword: 'abc',
    });
    expect(applyQuickView(base, 'ANOMALY')).toMatchObject({ anomalyTypesFilter: [1, 2, 3] });
    expect(applyQuickView(base, 'ALL')).toMatchObject({
      status: undefined,
      overdueFilter: undefined,
      anomalyTypesFilter: undefined,
      isTestFilter: undefined,
    });
  });

  it('异常标签可多选叠加并取消', () => {
    let values: Record<string, any> = { status: 0, overdueFilter: 'true' };
    values = toggleAnomalyType(values, 1);
    expect(values.anomalyTypesFilter).toEqual([1]);
    expect(values.status).toBeUndefined();
    expect(values.overdueFilter).toBeUndefined();
    values = toggleAnomalyType(values, 2);
    expect(values.anomalyTypesFilter).toEqual([1, 2]);
    values = toggleAnomalyType(values, 1);
    expect(values.anomalyTypesFilter).toEqual([2]);
  });

  it('清空筛选保留非筛选字段', () => {
    expect(clearMonitorFormFilters({ fixed: 1, title: 'abc', status: 0 })).toEqual({
      fixed: 1,
      title: undefined,
      defId: undefined,
      deptId: undefined,
      starter: undefined,
      currentNodeKey: undefined,
      status: undefined,
      urgency: undefined,
      overdueFilter: undefined,
      anomalyTypesFilter: undefined,
      isTestFilter: undefined,
      timeRange: undefined,
    });
  });
});

describe('normalizeFormValues', () => {
  it('把 ProForm 格式化后的字段名还原为表单字段名', () => {
    expect(
      normalizeFormValues({
        statuses: 0,
        urgent: 1,
        overdue: 'true',
        anomalyTypes: [1, 2],
        isTest: 0,
        keyword: 'abc',
        beginTime: '2026-12-01',
        endTime: '2026-12-13',
      }),
    ).toEqual({
      title: 'abc',
      status: 0,
      urgency: 1,
      overdueFilter: 'true',
      anomalyTypesFilter: [1, 2],
      isTestFilter: 0,
      timeRange: ['2026-12-01', '2026-12-13'],
    });
  });

  it('格式化字段与原始字段同时存在时，以格式化字段为准', () => {
    expect(normalizeFormValues({ status: 4, statuses: 0 })).toEqual({ status: 0 });
  });
});

describe('多选流程定义', () => {
  it('URL defIds 逗号串解析为数组并回写表单', () => {
    const query = parseMonitorQuery('defIds=107%2C108');
    expect(query.defIds).toEqual(['107', '108']);
    expect(query.defId).toBe('107');
    expect(toFormInitialValues(query).defId).toBe('107,108');
    expect(serializeMonitorQuery(query)).toContain('defIds=107%2C108');
  });

  it('表单逗号串转换为后端 defIds 参数', () => {
    expect(formValuesToApiParams({ defId: '107,108' })).toEqual({ defIds: '107,108' });
  });
});

describe('hasActiveMonitorFilter / loadErrorKind', () => {
  it('只识别查询条件，不把分页和模式当筛选', () => {
    expect(hasActiveMonitorFilter(parseMonitorQuery('current=2&pageSize=50&mode=virtual'))).toBe(false);
    expect(hasActiveMonitorFilter(parseMonitorQuery('keyword=abc'))).toBe(true);
  });

  it('识别 403 为无权限，其余为普通错误', () => {
    expect(loadErrorKind({ response: { status: 403 } })).toBe('forbidden');
    expect(loadErrorKind({ code: 403 })).toBe('forbidden');
    expect(loadErrorKind({ msg: '无权限访问' })).toBe('forbidden');
    expect(loadErrorKind({ msg: '网络异常' })).toBe('error');
  });
});
