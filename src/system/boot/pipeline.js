/* NovaOS 系统层 —— 启动管线
 *
 * 旧实现的启动顺序是 main.js 里 20 多个 await 排出来的"剧本"：
 * 顺序靠人工维护、失败靠逐行 try/catch、阶段耗时靠手写插桩。
 *
 * 现在改成声明式：阶段（phase）→ 任务（task），每个任务有 id、可选 critical。
 * 规则：
 *   - 阶段之间串行；阶段内任务并发（Promise.allSettled），互不阻塞；
 *   - 单个任务失败 → 记入 failures 并上报，不中断其他任务；
 *   - critical 任务失败 → 抛出，由组合根决定是否展示致命错误屏；
 *   - 每个阶段自动打点（bootPerf.mark(phase.id)），不再手写插桩。
 */

/** 把异常压成可读文本（启动失败时展示到引导屏） */
function describeError(e) {
  return e?.stack || e?.message || String(e);
}

/**
 * @param {Array<{id: string, label?: string, tasks: Array<{id: string, critical?: boolean, run: Function}>}>} phases
 * @param {object} ctx 传给每个任务的上下文（服务集合、日志函数等）
 * @param {{onFailure?: Function, mark?: Function, log?: Function}} [hooks]
 */
export async function runPipeline(phases, ctx, hooks = {}) {
  const failures = [];
  const timings = {};

  for (const phase of phases) {
    const t0 = performance.now();
    hooks.log?.(phase.label || phase.id);

    /* allSettled：任何一个任务失败都不会让同阶段的其他任务半途而废 */
    const settled = await Promise.allSettled(phase.tasks.map(task => Promise.resolve().then(() => task.run(ctx))));

    settled.forEach((res, i) => {
      if (res.status === 'fulfilled') return;
      const task = phase.tasks[i];
      failures.push({ phase: phase.id, task: task.id, error: res.reason });
      hooks.onFailure?.({ phase: phase.id, task: task.id, error: res.reason });
    });

    timings[phase.id] = Math.round(performance.now() - t0);
    hooks.mark?.(phase.id);

    /* 关键任务失败 = 系统无法继续（例如存储与内核都没起来） */
    const fatal = settled.find((res, i) => res.status === 'rejected' && phase.tasks[i].critical);
    if (fatal) {
      const task = phase.tasks[settled.indexOf(fatal)];
      const err = new Error(`启动阶段 ${phase.id} 的关键任务 ${task.id} 失败：${describeError(fatal.reason)}`);
      err.cause = fatal.reason;
      err.failures = failures;
      throw err;
    }
  }

  return { failures, timings };
}

/** 把一个可能同步抛错的函数包装成任务 */
export function task(id, run, opts = {}) {
  return { id, run, ...opts };
}
