/* NovaOS 开发者工具箱：HTTP 请求代码片段生成纯算法 */

/**
 * genSnippets({ method, url, headers: {k:v}, body, contentType })
 * → { curl, fetch, xhr, python, java, go }
 */
export function genSnippets(opts) {
  const method = String(opts.method || 'GET').toUpperCase();
  const url = String(opts.url || 'https://api.example.com/endpoint');
  const headers = opts.headers || {};
  const body = opts.body == null ? '' : String(opts.body);
  const ct = opts.contentType || 'application/json';
  const hasBody = body !== '' && method !== 'GET' && method !== 'HEAD';
  const headerLines = Object.keys(headers).map(k => [k, headers[k]]);
  if (hasBody) headerLines.unshift(['Content-Type', ct]);

  const curlHeaders = headerLines.map(([k, v]) => `  -H '${k}: ${v}'`).join(' \\\n');
  const curl = [
    `curl -X ${method} '${url}' \\`,
    curlHeaders + (curlHeaders ? ' \\' : ''),
    hasBody ? `  -d '${body.replace(/'/g, "'\\''")}'` : '',
  ].filter(Boolean).join('\n');

  const fetchHeaders = headerLines.map(([k, v]) => `    '${k}': '${v}'`).join(',\n');
  const fetchJs = hasBody
    ? `fetch('${url}', {\n  method: '${method}',\n  headers: {\n${fetchHeaders}\n  },\n  body: ${JSON.stringify(body)}\n}).then(r => r.text()).then(console.log).catch(console.error);`
    : `fetch('${url}', {\n  method: '${method}',\n  headers: {\n${fetchHeaders}\n  }\n}).then(r => r.text()).then(console.log).catch(console.error);`;

  const xhrHeader = headerLines.map(([k, v]) => `xhr.setRequestHeader('${k}', '${v}');`).join('\n');
  const xhr = [
    `const xhr = new XMLHttpRequest();`,
    `xhr.open('${method}', '${url}');`,
    xhrHeader,
    hasBody ? `xhr.setRequestHeader('Content-Type', '${ct}');` : '',
    `xhr.onload = () => console.log(xhr.status, xhr.responseText);`,
    `xhr.onerror = () => console.error(xhr.statusText);`,
    hasBody ? `xhr.send(${JSON.stringify(body)});` : `xhr.send();`,
  ].filter(Boolean).join('\n');

  const pyHeaders = headerLines.map(([k, v]) => `    '${k}': '${v}',`).join('\n');
  const python = [
    `import requests`,
    ``,
    `resp = requests.${method.toLowerCase()}(`,
    `    '${url}',`,
    `    headers={`,
    pyHeaders,
    `    },`,
    hasBody ? `    data=${JSON.stringify(body)},` : ``,
    `)`,
    `print(resp.status_code, resp.text)`,
  ].filter(l => l !== '').join('\n');

  const javaHeaders = headerLines.map(([k, v]) => `        .addHeader("${k}", "${v}")`).join('\n');
  const java = [
    `OkHttpClient client = new OkHttpClient();`,
    `RequestBody body = RequestBody.create(`,
    `        "${body.replace(/"/g, '\\"')}",`,
    `        MediaType.parse("${ct}"));`,
    `Request request = new Request.Builder()`,
    `        .url("${url}")`,
    `        .method("${method}", body)`,
    javaHeaders,
    `        .build();`,
    `try (Response response = client.newCall(request).execute()) {`,
    `    System.out.println(response.code() + " " + response.body().string());`,
    `}`,
  ].join('\n');

  const goHeaders = headerLines.map(([k, v]) => `\t\t"${k}": "${v}",`).join('\n');
  const go = [
    `package main`,
    ``,
    `import (`,
    `\t"fmt"`,
    `\t"io"`,
    `\t"net/http"`,
    `)`,
    ``,
    `func main() {`,
    hasBody ? `\treq, err := http.NewRequest("${method}", "${url}", strings.NewReader(${JSON.stringify(body)}))` : `\treq, err := http.NewRequest("${method}", "${url}", nil)`,
    `\tif err != nil {`,
    `\t\tpanic(err)`,
    `\t}`,
    `\treq.Header = map[string][]string{`,
    goHeaders,
    `\t}`,
    `\tresp, err := http.DefaultClient.Do(req)`,
    `\tif err != nil {`,
    `\t\tpanic(err)`,
    `\t}`,
    `\tdefer resp.Body.Close()`,
    `\tb, _ := io.ReadAll(resp.Body)`,
    `\tfmt.Println(resp.Status, string(b))`,
    `}`,
  ].join('\n');

  return { curl, fetch: fetchJs, xhr, python, java, go };
}