import { useEffect, useState } from 'react';
import { pickPayload } from '@/utils/utils';
import { getProcessSettings, type ProcessSettingGroup } from '@/services/workflow';

export interface ProcessRuntimeSettings {
  function: Record<string, any>;
  remind: Record<string, any>;
  annex: Record<string, any>;
  opinion: Record<string, any>;
  customPage: Record<string, any>;
}

const EMPTY: ProcessRuntimeSettings = {
  function: {},
  remind: {},
  annex: {},
  opinion: {},
  customPage: {},
};

const GROUPS: ProcessSettingGroup[] = ['function', 'remind', 'annex', 'opinion', 'customPage'];

// 同一 defId 的运行期设置只请求一次，所有调用方（发起页 + 每个字段的 FieldControl）共享。
// 背景：FieldControl 每个字段实例都会调本 hook，字段多时会对 5 个 settings 接口发出 5×N 次
// 请求；对没有流程设置权限的用户，这些请求全部 401，形成请求风暴（实测 450 次 401）。
type CacheEntry = { promise: Promise<ProcessRuntimeSettings>; value?: ProcessRuntimeSettings };
const cache = new Map<string, CacheEntry>();

function loadSettings(defId: string | number): Promise<ProcessRuntimeSettings> {
  const key = String(defId);
  const hit = cache.get(key);
  if (hit) return hit.promise;

  const entry: CacheEntry = {
    promise: Promise.all(GROUPS.map((g) => getProcessSettings(defId, g).catch(() => null))).then((responses) => {
      const next = { ...EMPTY } as ProcessRuntimeSettings;
      GROUPS.forEach((g, i) => {
        (next as any)[g] = pickPayload(responses[i] as any) || {};
      });
      entry.value = next;
      return next;
    }),
  };
  cache.set(key, entry);
  return entry.promise;
}

/**
 * 运行期读取流程级设置：发起/办理/预览页共用，避免各页面重复请求。
 * 同一 defId 在页面生命周期内只发一次请求（模块级缓存），N 个字段控件共享同一结果。
 */
export function useProcessRuntimeSettings(defId?: string | number) {
  const [settings, setSettings] = useState<ProcessRuntimeSettings>(() => {
    const cached = defId != null ? cache.get(String(defId))?.value : undefined;
    return cached || EMPTY;
  });

  useEffect(() => {
    if (!defId) {
      setSettings(EMPTY);
      return;
    }
    let alive = true;
    const key = String(defId);
    const cached = cache.get(key);
    if (cached?.value) {
      // 已加载完成，直接同步（setState in effect 仅一次）
      if (alive) setSettings(cached.value);
      return () => { alive = false; };
    }
    loadSettings(defId).then((next) => {
      if (alive) setSettings(next);
    });
    return () => {
      alive = false;
    };
  }, [defId]);

  return settings;
}

export default useProcessRuntimeSettings;
