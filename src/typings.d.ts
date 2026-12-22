declare module '*.css';
declare module '*.less';
declare module '*.scss';
declare module '*.sass';
declare module '*.svg';
declare module '*.png';
declare module '*.jpg';
declare module '*.jpeg';
declare module '*.gif';
declare module '*.bmp';
declare module '*.tiff';
declare module '*.md' {
  const content: string;
  export default content;
}
declare module 'mockjs';

/** ProColumns 兼容类型：保留 pro-components 旧版 hideInSearch 等历史属性 */
type ProColumnsCompat<T = any> = import('@ant-design/pro-components').ProColumns<T> & {
  hideInSearch?: boolean;
};

// Univer UI 本地构建产物未附 locale 声明；该模块仅提供语言包默认导出。
declare module '@univerjs/ui/locale/zh-CN';

declare const __APP_VERSION__: string;
declare const __UMI_VERSION__: string;
declare const __UTOO_VERSION__: string;

// Umi 4 的生成导出在 TypeScript 7 下未被 umi/index.d.ts 完整再导出，
// 这里显式补齐 @umijs/max 的运行时导出与类型，避免改动 Umi 生成文件。
declare module '@umijs/max' {
  export * from '@@/exports';
  export { defineConfig } from 'umi/dist/defineConfig';
  export type { RunTimeLayoutConfig } from '@@/plugin-layout/types.d';
}
