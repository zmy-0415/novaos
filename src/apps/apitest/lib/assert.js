/* 接口调试台：发送前断言（纯函数，无 DOM）
 * 三步顺序与旧版 UI 一致：URL 非空 → 环境变量齐全 → 请求可组装。
 * 结果 code 决定 UI 的提示方式：'no-url' / 'missing-vars' / 'invalid' / 'ok'。
 */
import { envMap, resolveDeep } from './vars.js';
import { buildRequest } from './build.js';

/** 对 url/params/headers/body/auth 做 {{变量}} 替换。返回 { value, missing } */
export function resolvedForSend(req, envVars) {
  const map = envMap(envVars || []);
  const probe = {
    url: req?.url,
    params: req?.params,
    headers: req?.headers,
    body: { mode: req?.body?.mode, text: req?.body?.text },
    auth: { ...(req?.auth || {}) },
  };
  return resolveDeep(probe, map);
}

/** 组装当前请求；缺失变量返回 { missing }，组装失败返回 { error } */
export function resolveRequest(req, envVars) {
  const { value, missing } = resolvedForSend(req, envVars);
  if (missing.length) return { missing };
  return buildRequest({ ...req, ...value });
}

/** 发送前断言：缺 URL 不组装、缺变量不发送、组装失败给错误文案 */
export function preflight(req, envVars) {
  if (!String(req?.url ?? '').trim()) return { code: 'no-url', missing: [], note: '', error: null, built: null };
  const built = resolveRequest(req, envVars);
  if (built.missing) return { code: 'missing-vars', missing: built.missing, note: '', error: null, built: null };
  if (built.error) return { code: 'invalid', missing: [], note: '', error: built.error, built: null };
  return { code: 'ok', missing: [], note: built.note || '', error: null, built };
}
