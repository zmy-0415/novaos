export default {
  summary: '接口调试台：设置方法/URL/请求体、发送请求、读取响应状态与摘要。',
  methods: {
    set_request: {
      description: '填写请求方法、URL 与请求体',
      params: { method: 'GET/POST/PUT/PATCH/DELETE 等', url: '请求 URL，可含 {{变量}}', body: '可选请求体' },
      handler: ({ args, setValue, $ }) => {
        if (args.method !== undefined) setValue('.api-method', String(args.method).toUpperCase());
        if (args.url !== undefined) setValue('.api-url', args.url);
        if (args.body !== undefined) setValue('.api-ta', args.body);
        return `请求：${$('.api-method')?.value || ''} ${$('.api-url')?.value || ''}`;
      },
    },
    send: {
      description: '发送当前请求并读取响应摘要（可能需要网络，异步完成）',
      handler: async ({ click, $, text, wait }) => { click('.api-send'); await wait(350); return `响应：${text('.api-resp-stat') || '请求已发送，稍后 get_state 查看'}；${String($('.api-resp-body')?.innerText || '').slice(0, 800)}`; },
    },
    abort: { description: '中止正在进行的请求', handler: ({ click, text }) => { click('.api-stop'); return text('.api-resp-stat') || '已请求中止。'; } },
    get_state: {
      description: '读取当前请求、响应状态与正文摘要',
      handler: ({ $, text }) => `请求：${$('.api-method')?.value || 'GET'} ${$('.api-url')?.value || ''}；请求体：${String($('.api-ta')?.value || '').slice(0, 300)}；${text('.api-resp-stat') || '尚无响应'}；响应：${String($('.api-resp-body')?.innerText || '').slice(0, 1000)}`,
    },
  },
};
