import { describe, expect, it } from 'vitest';
import { resolveMenuAction, MENUS_OPTIONS, DEFAULT_MENUS, REQUIRED_MENUS } from './wfDict';

/**
 * 办理页菜单码 → 动作映射契约测试。
 *
 * 防止再次出现「未接入的码被兜底成催办」或「transfer/deliver 别名漂移」这类问题。
 */
describe('resolveMenuAction', () => {
  it('提交/退回/催办是直接动作', () => {
    for (const code of ['submit', 'reject', 'urge']) {
      expect(resolveMenuAction(code)).toEqual({ kind: 'direct', action: code });
    }
  });

  it('征询回复/收回/超时设置是直接动作（无需选人弹窗）', () => {
    for (const code of ['consultReply', 'consultRetract', 'timeoutSet']) {
      expect(resolveMenuAction(code)).toEqual({ kind: 'direct', action: code });
    }
  });

  it('转办/加签/抄送/征询发出需弹窗', () => {
    for (const code of ['forward', 'sign', 'circulate', 'attach',
      'consult', 'consultFb', 'consultNoFb', 'consultTransfer']) {
      expect(resolveMenuAction(code)).toEqual({ kind: 'modal', action: code });
    }
  });

  it('抄送收回（含兼容别名 forwardRetract）统一落到专用弹窗', () => {
    expect(resolveMenuAction('circulateRetract')).toEqual({ kind: 'modal', action: 'circulateRetract' });
    expect(resolveMenuAction('forwardRetract')).toEqual({ kind: 'modal', action: 'circulateRetract' });
  });

  it('transfer/deliver 是 forward 的语义别名', () => {
    expect(resolveMenuAction('transfer')).toEqual({ kind: 'alias', action: 'forward' });
    expect(resolveMenuAction('deliver')).toEqual({ kind: 'alias', action: 'forward' });
  });

  it('未接入的码必须 unsupported，绝不能兜底成催办', () => {
    for (const code of ['flowSet', 'submitToReject', 'printLog', 'custom', 'xxx']) {
      expect(resolveMenuAction(code)).toEqual({ kind: 'unsupported', action: code });
    }
  });

  it('字典里的每个码都有明确归类', () => {
    for (const item of MENUS_OPTIONS) {
      expect(['direct', 'modal', 'alias', 'unsupported']).toContain(
        resolveMenuAction(item.value).kind,
      );
    }
  });

  it('默认菜单含必填项，且默认项都是已接入动作', () => {
    for (const required of REQUIRED_MENUS) {
      expect(DEFAULT_MENUS).toContain(required);
    }
    for (const code of DEFAULT_MENUS) {
      expect(resolveMenuAction(code).kind).not.toBe('unsupported');
    }
  });
});

// —— 操作菜单「未配置」显示契约（修复设计器误显示问题，2026-12-10）——
describe('operateMenuConfigured / operateMenuLabels（显示层不兜底）', () => {
  it('未配置与显式空配置都算「未配置」', async () => {
    const { operateMenuConfigured, operateMenuLabels } = await import('./nodeSettings');
    expect(operateMenuConfigured(undefined)).toBe(false);
    expect(operateMenuConfigured({})).toBe(false);
    expect(operateMenuConfigured({ items: [], menus: [] })).toBe(false);
    expect(operateMenuLabels(undefined)).toEqual([]);
    expect(operateMenuLabels({ items: [], menus: [] })).toEqual([]);
  });

  it('已配置则只显示原始启用项，不注入 DEFAULT_MENUS', async () => {
    const { operateMenuConfigured, operateMenuLabels } = await import('./nodeSettings');
    expect(operateMenuConfigured({ menus: ['urge'] })).toBe(true);
    expect(operateMenuLabels({ menus: ['urge'] })).toEqual(['催办']);
    expect(operateMenuLabels({ items: [{ key: 'urge', enabled: true }, { key: 'submit', enabled: false }] }))
      .toEqual(['催办']);
  });

  it('缺省时 defaultOperateMenu 仍保留产品默认值（新建节点开箱即用）', async () => {
    const { defaultOperateMenu, menusFromItems } = await import('./nodeSettings');
    expect(menusFromItems(defaultOperateMenu().items)).toEqual(['submit', 'save', 'reject', 'forward']);
  });
});
