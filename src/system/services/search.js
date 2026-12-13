/* NovaOS 服务 —— 全局文件内容搜索
 * 实现已迁到 fsindex.js（增量索引）；本模块保留原导出，避免调用方改动。
 */
export { searchContent, warmIndex, invalidateIndex, indexStats } from './fsindex.js';
