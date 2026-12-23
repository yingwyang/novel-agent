import type { Api } from './types.ts';
import { httpApi } from './http.ts';

/**
 * 唯一数据通路：HTTP。
 *
 * 桌面版也只是「起服务 + 开窗口」，渲染层拿到的就是这个 httpApi——
 * 没有第二套 IPC 实现，组件只认 Api 接口。
 */
export const api: Api = ((window as unknown as { api?: Api }).api) || httpApi;
export const isIpc = !!(window as unknown as { api?: Api }).api;

export * from './types.ts';
