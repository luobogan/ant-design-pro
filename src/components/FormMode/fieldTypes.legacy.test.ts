import { describe, expect, it } from 'vitest';
import { LEGACY_FIELD_HTML_TYPE, LEGACY_POSITION_HTML_TYPE, fromLegacyType, toLegacyType } from './fieldTypes';

/**
 * 既有规范（既有规范）原生字段类型 ↔ 自有编码 映射的验收测试。
 *
 * 对应改造计划「S0 / M1」验收标准：
 *  1. fieldhtmltype 1–9 × 子类型映射可用；
 *  2. 双向可逆（核心组合往返后 htmlType 一致）；
 *  3. 浏览按钮以「本部署实测语义」为准，禁止照搬 既有规范 标准字典；
 *  4. 日期/时间必须靠 dbType 与「部门」消歧；
 *  5. 无法无损表达时 lossy=true 且带 note，绝不静默丢信息。
 */
describe('既有规范 字段类型双向映射（fieldTypes）', () => {
  it('既有规范 → 自有：基础类型映射正确', () => {
    expect(fromLegacyType(LEGACY_FIELD_HTML_TYPE.TEXT, 1)?.htmlType).toBe(1);
    expect(fromLegacyType(LEGACY_FIELD_HTML_TYPE.TEXTAREA)?.htmlType).toBe(2);
    // 既有规范 复选框(4) → 自有 6；既有规范 选择框(5) → 自有 4；既有规范 附件(6) → 自有 5
    expect(fromLegacyType(LEGACY_FIELD_HTML_TYPE.CHECKBOX)?.htmlType).toBe(6);
    expect(fromLegacyType(LEGACY_FIELD_HTML_TYPE.SELECT)?.htmlType).toBe(4);
    expect(fromLegacyType(LEGACY_FIELD_HTML_TYPE.AFFIX)?.htmlType).toBe(5);
    // 特殊字段：1=自定义链接
    expect(fromLegacyType(LEGACY_FIELD_HTML_TYPE.ESPECIAL, 1)?.type).toBe(1);
  });

  it('既有规范 → 自有：浏览按钮按「本部署实测」映射（禁止照搬标准字典）', () => {
    // 标准字典写 4=文档，本部署实测 4=部门
    expect(fromLegacyType(3, 4)?.browserType).toBe(2);
    // 9 / 37 均为文档（前端文档选项 24）
    expect(fromLegacyType(3, 9)?.browserType).toBe(24);
    expect(fromLegacyType(3, 37)?.browserType).toBe(24);
    // 17 = 多人力资源(161)，而非多部门
    expect(fromLegacyType(3, 17)?.browserType).toBe(161);
    // 164 = 分部(18)，而非「自定义浏览按钮」
    expect(fromLegacyType(3, 164)?.browserType).toBe(18);
  });

  it('既有规范 → 自有：日期/时间必须靠 dbType 与「部门」消歧（TYPE=2 有歧义）', () => {
    // dbType 像日期 → 98 日期 / 99 时间
    expect(fromLegacyType(3, 2, 'char(10)')?.browserType).toBe(98);
    expect(fromLegacyType(3, 19, 'datetime')?.browserType).toBe(99);
    // dbType 非日期 → TYPE=2 是部门
    expect(fromLegacyType(3, 2, 'varchar(100)')?.browserType).toBe(2);
    // 未传 dbType → 按日期兜底并标注 lossy（不静默）
    const ambiguous = fromLegacyType(3, 2);
    expect(ambiguous?.browserType).toBe(98);
    expect(ambiguous?.lossy).toBe(true);
    expect(ambiguous?.note).toContain('dbType');
  });

  it('既有规范 → 自有：8 公共选择框 / 9 位置', () => {
    const pub = fromLegacyType(LEGACY_FIELD_HTML_TYPE.PUBLIC_SELECT);
    expect(pub?.htmlType).toBe(4);
    expect(pub?.type).toBe(2); // 复用「选择框 + 单选」表达
    expect(pub?.lossy).toBe(true);

    const pos = fromLegacyType(LEGACY_FIELD_HTML_TYPE.POSITION);
    expect(pos?.htmlType).toBe(LEGACY_POSITION_HTML_TYPE); // 预留类型 10
    expect(pos?.lossy).toBe(true);
  });

  it('自有 → 既有规范：文本子类型与降级场景', () => {
    expect(toLegacyType(1, 4)?.legacyFieldType).toBe(2); // 整数
    expect(toLegacyType(1, 5)?.legacyFieldType).toBe(3); // 浮点
    expect(toLegacyType(6)?.legacyHtmlType).toBe(LEGACY_FIELD_HTML_TYPE.CHECKBOX);
    expect(toLegacyType(5)?.legacyHtmlType).toBe(LEGACY_FIELD_HTML_TYPE.AFFIX);
    expect(toLegacyType(3, 98, 98)?.legacyFieldType).toBe(2); // 自有日期(98) → 既有规范 日期(2)
    expect(toLegacyType(3, 99, 99)?.legacyFieldType).toBe(19); // 自有时间(99) → 既有规范 时间(19)

    // 布局(8)/正文(9) 在 既有规范 无对应 → 降级且标注
    const layout = toLegacyType(8);
    expect(layout?.lossy).toBe(true);
    expect(layout?.note).toContain('无直接对应');
  });

  it('双向可逆：核心组合往返后 htmlType 保持一致', () => {
    // 说明：浏览按钮子类型存在「多对一」（如 既有规范 的 2/4 均映射到自有部门 2），
    // 反向只能取代表值，故此处断言 htmlType 可逆（子类型可逆性见具体用例）。
    const cases: Array<[number, number | undefined, string | undefined]> = [
      [LEGACY_FIELD_HTML_TYPE.TEXT, 1, undefined],
      [LEGACY_FIELD_HTML_TYPE.TEXT, 2, undefined],
      [LEGACY_FIELD_HTML_TYPE.TEXT, 3, undefined],
      [LEGACY_FIELD_HTML_TYPE.TEXT, 4, undefined],
      [LEGACY_FIELD_HTML_TYPE.TEXT, 5, undefined],
      [LEGACY_FIELD_HTML_TYPE.TEXTAREA, undefined, undefined],
      [LEGACY_FIELD_HTML_TYPE.BROWSER, 1, 'varchar(100)'],
      [LEGACY_FIELD_HTML_TYPE.BROWSER, 2, 'varchar(100)'],
      [LEGACY_FIELD_HTML_TYPE.BROWSER, 17, 'varchar(100)'],
      [LEGACY_FIELD_HTML_TYPE.CHECKBOX, undefined, undefined],
      [LEGACY_FIELD_HTML_TYPE.SELECT, undefined, undefined],
      [LEGACY_FIELD_HTML_TYPE.AFFIX, undefined, undefined],
      [LEGACY_FIELD_HTML_TYPE.ESPECIAL, 1, undefined],
    ];

    for (const [legacyHt, legacyFt, db] of cases) {
      const self = fromLegacyType(legacyHt, legacyFt, db);
      expect(self, `既有规范(${legacyHt},${legacyFt}) 应可映射`).not.toBeNull();
      const back = toLegacyType(self!.htmlType, self!.type, self!.browserType);
      expect(back?.legacyHtmlType, `既有规范(${legacyHt},${legacyFt}) 往返后 htmlType 应一致`).toBe(legacyHt);
    }
  });

  it('未知 既有规范 类型返回 null（不猜测、不兜底为文本）', () => {
    expect(fromLegacyType(0)).toBeNull();
    expect(fromLegacyType(99)).toBeNull();
  });
});
