/* 接口调试台：视图小工具（仅包装 sdk 图标，供各面板复用同一个 class） */
import { icon } from '../../../system/sdk/icons.js';

export const ic = (name, size = 13) => `<span class="api-ic">${icon(name, size)}</span>`;
