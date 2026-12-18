/**
 * Excel 布局表单值 → 「字段名 → 值」映射。
 *
 * <p>为什么需要它：Excel 布局表单（ExcelPreview）内部的值 key 是**单元格坐标**
 * （主表 `{sheetId}__{row}__{col}`，明细表行 `dt{idx}__r{n}__{sheetId}__{row}__{col}`），
 * 而流程引擎的出口条件 UEL（如 `${amount > 1000}`）、节点字段权限、后端必填矩阵
 * 用的都是**字段名**。两个命名空间必须打通，否则「填了表单却走不到对应分支」。</p>
 *
 * <p>产出规则（与后端 `WfTestServiceImpl` 的必填校验口径一致——它按
 * `cellKey 命中 或 字段名命中` 双重判定）：</p>
 * <ul>
 *   <li>主表字段 → 直接用字段名做 key：`{ amount: 100 }`；</li>
 *   <li>明细表字段 → 带表号前缀：`{ 'dt1__amount': 100 }`（多行时取首个非空行）；</li>
 *   <li>空值（''/null/undefined）不产出，避免把已有快照值覆盖成空。</li>
 * </ul>
 *
 * <p>调用方通常把「原始坐标键值」与「本函数产出」合并后一起下发：坐标键供 Excel 布局
 * 回显（initialValues 按坐标读），字段名供引擎变量/网关条件使用。</p>
 */

import { collectFormulaResults, type CustomFunctionResolver } from './formulaUtils';

type AnyObj = Record<string, any>;

/** 只认「输入格」：cellType 为空（老布局）或 =field；标签/元素/明细标记格不承载值 */
const isFieldMeta = (meta: any): boolean => {
  if (!meta || !meta.fieldName) return false;
  const t = meta.cellType;
  return t == null || t === '' || t === 'field';
};

/** 坐标键解析：主表 `sheet__r__c`；明细表行 `dt{idx}__r{n}__sheet__r__c` */
const CELL_KEY_RE = /^(?:dt(\d+)__r(\d+)__)?(.+?)__(\d+)__(\d+)$/;

/** 布局里所有「坐标 → 字段名（+明细表号）」索引 */
const buildMetaIndex = (layoutData: any): Map<string, { fieldName: string; dtIdx?: number }> => {
  const index = new Map<string, { fieldName: string; dtIdx?: number }>();
  const scan = (layout: any, dtIdx?: number) => {
    const sheets = layout?.sheets;
    if (!sheets) return;
    const order: string[] = layout.sheetOrder || Object.keys(sheets);
    order.forEach((sid) => {
      const sheet = sheets[sid];
      if (!sheet) return;
      const cellData = sheet.cellData || {};
      Object.entries(cellData).forEach(([rk, rowData]) => {
        Object.entries((rowData as AnyObj) || {}).forEach(([ck, cell]) => {
          const meta = (cell as any)?.fieldMeta;
          if (!isFieldMeta(meta)) return;
          const loc = `${sheet.id ?? sid}__${rk}__${ck}`;
          if (!index.has(loc)) {
            index.set(loc, { fieldName: String(meta.fieldName), dtIdx });
          }
        });
      });
    });
  };
  scan(layoutData);
  const detailTables = layoutData?.detailTables || {};
  Object.keys(detailTables).forEach((k) => {
    const idx = Number(k);
    scan(detailTables[k], Number.isFinite(idx) ? idx : undefined);
  });
  return index;
};

/** 是否为空值（空串 / null / undefined；0 与 false 视为有值） */
const isBlank = (v: any): boolean => v === undefined || v === null || v === '';

/**
 * 收集「字段名 → 值」。
 *
 * <p>除坐标键翻译外，**并入公式结果**（按目标字段名 destField）：公式格没有 fieldMeta，
 * 不会被坐标键翻译命中，但其计算结果必须进入提交载荷（既有规范 getFormulaNew 语义）。
 * 公式结果在后合并，故同名时以公式为准（destField 本就是公式的写入目标）。</p>
 *
 * @param customFns 自定义函数（workflow_formula）解析器，供公式里的自定义函数求值
 */
export function collectFieldValues(
  layoutData: any,
  values: AnyObj,
  customFns?: CustomFunctionResolver,
): AnyObj {
  const out: AnyObj = {};
  if (!layoutData || !values) return out;
  const index = buildMetaIndex(layoutData);
  if (index.size > 0) {
    Object.keys(values).forEach((key) => {
      const m = CELL_KEY_RE.exec(key);
      if (!m) return;
      const cellKey = m[3] + '__' + m[4] + '__' + m[5];
      const hit = index.get(cellKey);
      if (!hit) return;
      const v = values[key];
      if (isBlank(v)) return;
      const outKey = hit.dtIdx != null ? `dt${hit.dtIdx}__${hit.fieldName}` : hit.fieldName;
      // 首个非空值生效（明细表多行时不会被后续行覆盖）
      if (isBlank(out[outKey])) out[outKey] = v;
    });
  }
  // 公式结果并入（公式格无 fieldMeta，只能靠 destField 落地）
  Object.assign(out, collectFormulaResults(layoutData, values, customFns));
  return out;
}

/**
 * 只保留「字段名键」，剔除 Excel 坐标键（`{sheetId}__{row}__{col}` / `dt{i}__r{n}__...`）。
 *
 * <p>为什么需要：提交载荷历来是 `{ ...values, ...collectFieldValues(layout, values) }`。
 * `collectFieldValues` 本身会把坐标键翻译成字段名键并过滤空值，但它前面那个 `...values`
 * 会把<b>原始坐标键整包</b>再摊进载荷 —— 而坐标键在后端一个都对不上业务列（被直接忽略），
 * 却会被当作流程变量注入引擎（`Sheet1__0__2` 这类垃圾变量），并让 payload 体积膨胀。
 * 这里给出「只保留字段名键」的收敛口径。注意：<b>不剔除空值</b> —— 清空字段后保存草稿
 * 仍需把该列写成 null，否则旧值会被保留、字段永远清不掉。</p>
 */
export function pickFieldNameValues(values: AnyObj): AnyObj {
  const out: AnyObj = {};
  if (!values) return out;
  Object.keys(values).forEach((k) => {
    if (CELL_KEY_RE.test(k)) return; // 坐标键 → 交给 collectFieldValues 翻译成字段名键
    out[k] = values[k];
  });
  return out;
}

/**
 * 收集明细表所有行：`detailRows = { "1": [{item_key:"...", amount:"..."}, ...] }`。
 *
 * <p>`collectFieldValues` 只把明细表首个非空行摊成 `dt1__字段`，适合 UEL/必填校验；
 * 业务明细必须保留所有行，故这里从坐标键 `dt{i}__r{n}__...` 还原整行，供后端写入明细表。</p>
 */
export function collectDetailRows(layoutData: any, values: AnyObj): Record<string, AnyObj[]> {
  const index = buildMetaIndex(layoutData);
  const grouped: Record<string, Record<number, AnyObj>> = {};
  Object.keys(values || {}).forEach((key) => {
    const m = /^dt(\d+)__r(\d+)__(.+?)__(\d+)__(\d+)$/.exec(key);
    if (!m) return;
    const dt = m[1];
    const row = Number(m[2]);
    const cellKey = `${m[3]}__${m[4]}__${m[5]}`;
    const hit = index.get(cellKey);
    if (!hit || hit.dtIdx == null) return;
    const v = values[key];
    if (isBlank(v)) return;
    if (!grouped[dt]) grouped[dt] = {};
    if (!grouped[dt][row]) grouped[dt][row] = {};
    grouped[dt][row][hit.fieldName] = v;
  });
  const out: Record<string, AnyObj[]> = {};
  Object.keys(grouped).forEach((dt) => {
    const rows = Object.keys(grouped[dt])
      .map(Number)
      .sort((a, b) => a - b)
      .map((r) => grouped[dt][r])
      .filter((r) => Object.keys(r).length > 0);
    if (rows.length) out[dt] = rows;
  });
  return out;
}

/**
 * 组装提交载荷：`{ 字段名键(直接来自 values) , 字段名键(由坐标键翻译), detailRows }`。
 * 坐标键一律不进载荷。发起 / 测试发起 / 保存草稿 / 办理提交 统一用这个口径。
 */
export function buildSubmitValues(
  layoutData: any,
  values: AnyObj,
  customFns?: CustomFunctionResolver,
): AnyObj {
  const formulaResults = collectFormulaResults(layoutData, values, customFns);
  // 公式结果先并入值集合，再汇总明细行；否则新增行里的公式结果不会进入 detailRows
  const detailRows = collectDetailRows(layoutData, { ...values, ...formulaResults });
  return {
    ...pickFieldNameValues(values),
    ...collectFieldValues(layoutData, values, customFns),
    ...(Object.keys(detailRows).length ? { detailRows } : {}),
  };
}

/**
 * 按快照字段裁剪表单值：只保留版本内字段（主表字段名键、dt{n}__字段键、detailRows 明细行字段）。
 *
 * <p>坐标键由布局约束（快照布局本身只含版本内字段），原样保留。
 * fieldNames 为空（无快照/存量数据）时原样返回副本，不裁剪。</p>
 */
export function trimValuesToFieldNames(data: AnyObj, fieldNames?: string[] | null): AnyObj {
  if (!data) return {};
  if (!Array.isArray(fieldNames) || !fieldNames.length) return { ...data };
  const allowed = new Set(fieldNames.map(String));
  const out: AnyObj = {};
  Object.keys(data).forEach((key) => {
    const v = data[key];
    if (key === 'detailRows') {
      if (v && typeof v === 'object') {
        const trimmed: Record<string, AnyObj[]> = {};
        Object.keys(v).forEach((dt) => {
          const rows = v[dt];
          if (!Array.isArray(rows)) return;
          trimmed[dt] = rows.map((row) => {
            const r: AnyObj = {};
            Object.keys(row || {}).forEach((f) => {
              if (allowed.has(f) || allowed.has(`dt${dt}__${f}`)) r[f] = row[f];
            });
            return r;
          });
        });
        out.detailRows = trimmed;
      }
      return;
    }
    if (CELL_KEY_RE.test(key)) {
      out[key] = v;
      return;
    }
    const dm = /^dt(\d+)__(.+)$/.exec(key);
    if (dm) {
      if (allowed.has(dm[2]) || allowed.has(key)) out[key] = v;
      return;
    }
    if (allowed.has(key)) out[key] = v;
  });
  return out;
}

/**
 * 反向补齐：把「字段名键」的值填到对应「坐标键」上，供 Excel 布局回显。
 *
 * <p>历史数据里两种键都可能存在：旧办理页（FieldRenderer）与测试页顶部场景表单
 * 写的是字段名键；Excel 布局路径写的是坐标键。ExcelPreview 的 initialValues 按坐标读，
 * 故这里把字段名键补成坐标键（坐标键已有值时以坐标键为准，不覆盖）。</p>
 *
 * <p>明细表支持 detailRows（物理明细表读回）多行展开：dt{idx}__r{n}__ 坐标键，
 * 与 collectDetailRows 写入口径对称；同时兼容旧的单行 dt{idx}__{fieldName} 键。</p>
 *
 * <p>传入 fieldNames（版本快照字段清单）时先按版本裁剪：只渲染版本内字段，
 * 不把当前结构新增字段带入旧单回显。</p>
 */
export function expandInitialValues(layoutData: any, data: AnyObj, fieldNames?: string[] | null): AnyObj {
  if (!data) return {};
  const trimmed = fieldNames && fieldNames.length ? trimValuesToFieldNames(data, fieldNames) : data;
  if (!layoutData) return trimmed || {};
  const out: AnyObj = { ...trimmed };
  const fill = (layout: any, dtIdx?: number) => {
    const sheets = layout?.sheets;
    if (!sheets) return;
    (layout.sheetOrder || Object.keys(sheets)).forEach((sid: string) => {
      const sheet = sheets[sid];
      const cellData = sheet?.cellData || {};
      Object.entries(cellData).forEach(([r, rowData]) => {
        Object.entries((rowData as AnyObj) || {}).forEach(([c, cell]) => {
          const meta = (cell as any)?.fieldMeta;
          if (!isFieldMeta(meta)) return;
          const fieldName = String(meta.fieldName);
          const byName = dtIdx != null ? trimmed[`dt${dtIdx}__${fieldName}`] : trimmed[fieldName];
          if (isBlank(byName)) return;
          const cellKey = `${sheet.id ?? sid}__${r}__${c}`;
          if (isBlank(out[cellKey])) out[cellKey] = byName;
        });
      });
    });
  };
  fill(layoutData);
  const detailTables = layoutData.detailTables || {};
  Object.keys(detailTables).forEach((k) => {
    const idx = Number(k);
    const sub = detailTables[k];
    const sheets = sub?.sheets;
    if (!sheets) return;
    // 多行明细：detailRows[idx] = [{字段:值}, ...]（物理明细表读回口径），
    // 逐行展开成 dt{idx}__r{n}__{sheetId}__{r}__{c}，与 collectDetailRows 的收集口径对称。
    const rows: AnyObj[] = Array.isArray(trimmed.detailRows?.[k]) ? trimmed.detailRows[k] : [];
    (sub.sheetOrder || Object.keys(sheets)).forEach((sid: string) => {
      const sheet = sheets[sid];
      const cellData = sheet?.cellData || {};
      Object.entries(cellData).forEach(([r, rowData]) => {
        Object.entries((rowData as AnyObj) || {}).forEach(([c, cell]) => {
          const meta = (cell as any)?.fieldMeta;
          if (!isFieldMeta(meta)) return;
          const fieldName = String(meta.fieldName);
          // ① 多行明细：每行独立命名空间
          rows.forEach((row, n) => {
            const v = row?.[fieldName];
            if (isBlank(v)) return;
            const cellKey = `dt${idx}__r${n}__${sheet.id ?? sid}__${r}__${c}`;
            if (isBlank(out[cellKey])) out[cellKey] = v;
          });
          // ② 兼容旧的单行字段名键 dt{idx}__{fieldName}（只对应首行）
          const byName = trimmed[`dt${idx}__${fieldName}`];
          if (isBlank(byName)) return;
          const cellKey = `dt${idx}__r0__${sheet.id ?? sid}__${r}__${c}`;
          if (isBlank(out[cellKey])) out[cellKey] = byName;
        });
      });
    });
  });
  return out;
}

export default collectFieldValues;
