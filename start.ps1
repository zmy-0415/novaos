# ============================================================
# NovaOS 本地服务器 —— 一键启动
#   用法: 右键"使用 PowerShell 运行"，或双击 start.bat
#   说明: 仅监听 127.0.0.1（本机回环，不暴露到局域网），
#         提供静态文件服务 + 内网站点代理（/proxy），无需管理员权限。
# ============================================================
param(
    [int]$Port = 8137,
    [switch]$NoBrowser    # 测试/自动化场景：不自动打开浏览器
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
if (-not $Root.EndsWith('\')) { $Root += '\' }

# ---- 关键：优先复用已运行的 NovaOS 实例 ----
# IndexedDB 数据按 origin（协议+主机+端口）隔离。若上次的服务器还在、
# 本次换端口启动，浏览器会视为另一个站点，数据看起来就"丢"了。
# 因此 8137 被占用时先探测它是不是 NovaOS，是则直接复用同一地址。
function Test-NovaPort([int]$p) {
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$p/" -UseBasicParsing -TimeoutSec 2
        return ($resp.Content -match 'NovaOS')
    } catch { return $false }
}

if (Test-NovaPort $Port) {
    Write-Host ''
    Write-Host "  NovaOS 已在 http://127.0.0.1:$Port 运行，直接打开（保持同一 origin，数据不丢）。" -ForegroundColor Yellow
    Write-Host ''
    if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$Port/" }
    exit 0
}

$Mime = @{
    '.html'  = 'text/html; charset=utf-8'
    '.htm'   = 'text/html; charset=utf-8'
    '.js'    = 'text/javascript; charset=utf-8'
    '.mjs'   = 'text/javascript; charset=utf-8'
    '.css'   = 'text/css; charset=utf-8'
    '.json'  = 'application/json; charset=utf-8'
    '.webmanifest' = 'application/manifest+json; charset=utf-8'
    '.md'    = 'text/markdown; charset=utf-8'
    '.txt'   = 'text/plain; charset=utf-8'
    '.svg'   = 'image/svg+xml'
    '.png'   = 'image/png'
    '.jpg'   = 'image/jpeg'
    '.jpeg'  = 'image/jpeg'
    '.gif'   = 'image/gif'
    '.webp'  = 'image/webp'
    '.ico'   = 'image/x-icon'
    '.woff'  = 'font/woff'
    '.woff2' = 'font/woff2'
}

$listener = $null
foreach ($p in @($Port) + (8138..8160)) {
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
        $listener.Start()
        break
    } catch { $listener = $null }
}
if (-not $listener) {
    Write-Host '无法绑定端口：8137 与备用端口均被占用。' -ForegroundColor Red
    exit 1
}
$Port = $listener.LocalEndpoint.Port
if ($Port -ne 8137) {
    Write-Host ''
    Write-Host "  [注意] 端口 8137 被其他程序占用，本次使用 $Port。" -ForegroundColor Yellow
    Write-Host '  IndexedDB 数据按"协议+主机+端口"隔离：不同端口的文件库互不相通。' -ForegroundColor Yellow
    Write-Host '  若之前的建的数据不见了，请在旧地址打开，或用 设置→系统→导出备份 迁移。' -ForegroundColor Yellow
}

Write-Host ''
Write-Host '  ==========================================' -ForegroundColor Cyan
Write-Host '   NovaOS v1.0 — 浏览器桌面系统' -ForegroundColor Cyan
Write-Host "   地址: http://127.0.0.1:$Port" -ForegroundColor Green
Write-Host '   停止: 关闭本窗口或按 Ctrl+C' -ForegroundColor Gray
Write-Host '  ==========================================' -ForegroundColor Cyan
Write-Host ''

if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$Port/" }

function Send-RawResponse($stream, [int]$code, [string]$desc, $headers, [byte[]]$body) {
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append("HTTP/1.1 $code $desc`r`n")
    foreach ($h in @($headers)) { if ($h) { [void]$sb.Append($h).Append("`r`n") } }
    $len = 0; if ($body) { $len = $body.Length }
    [void]$sb.Append("Content-Length: $len`r`nConnection: close`r`n`r`n")
    $hb = [Text.Encoding]::UTF8.GetBytes($sb.ToString())
    $stream.Write($hb, 0, $hb.Length)
    if ($body -and $body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
    $stream.Flush()
}

# ---- 宿主桥接 /host/*（读写真实磁盘 + 执行真实命令）：实现放在 tools/host-api.ps1 ----
$NovaHostApi = Join-Path $PSScriptRoot 'tools\host-api.ps1'
if (Test-Path -LiteralPath $NovaHostApi) {
    try {
        . $NovaHostApi
        $novaRootsTip = if ($env:NOVA_HOST_ROOTS) { "根目录白名单: $env:NOVA_HOST_ROOTS" } else { '根目录白名单: 未设置（全盘可访问，个人机适用；可用 NOVA_HOST_ROOTS 收紧）' }
        Write-Host "   宿主桥接: 已启用（fs · exec · job · ports · toolchains · idea-runs · db）· $($novaRootsTip)· 令牌: $(if ($env:NOVA_HOST_TOKEN) { '已启用' } else { '未启用' })" -ForegroundColor Gray
    } catch {
        Write-Host "   宿主桥接: 加载失败，已禁用（$($_.Exception.Message)）" -ForegroundColor DarkYellow
    }
} else {
    Write-Host '   宿主桥接: 未启用（缺少 tools/host-api.ps1）' -ForegroundColor DarkYellow
}

# ============================================================
# NovaOS 站点代理 —— 让设置 X-Frame-Options 的内网站点可嵌入 iframe
#   地址形态: http://127.0.0.1:8137/proxy/https://pma-int2.sinolifeamc.com/xxx
#   原理: 本机转发请求，剥掉 X-Frame-Options / CSP(frame-ancestors) 等嵌入限制头，
#         使代理页与 NovaOS 同源且无嵌入限制；HTML/CSS/JS 内的绝对地址同步改写，
#         并注入前端垫片，让页面后续动态发出的 /api、绝对 URL 请求也走代理。
#   白名单: 内置 pma-int2.sinolifeamc.com；可用环境变量 NOVA_PROXY_HOSTS 追加
#           （逗号分隔，如 NOVA_PROXY_HOSTS=host1,host2:8443），或直接改下面的数组。
#           本机回环 http（127.0.0.1 / localhost / [::1]）自动放行，便于预览 dev server。
# ============================================================
$ProxyAllowedHosts = @('pma-int2.sinolifeamc.com')
if ($env:NOVA_PROXY_HOSTS) {
    foreach ($h in ($env:NOVA_PROXY_HOSTS -split '[,;]' | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
        if ($ProxyAllowedHosts -notcontains $h) { $ProxyAllowedHosts += $h }
    }
}

try {
    Add-Type -AssemblyName System.IO.Compression -ErrorAction SilentlyContinue
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor [System.Net.SecurityProtocolType]::Tls
    [System.Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }   # 内网私有 CA 证书放行
    [System.Net.ServicePointManager]::Expect100Continue = $false
    [System.Net.ServicePointManager]::DefaultConnectionLimit = 64
} catch { }

# 前端垫片：注入到每个代理页面，让页面后续动态发出的 /api、绝对 URL 请求同样走代理
$NovaShimTemplate = @'
<script data-nova-proxy="1">
(function () {
  if (window.__NOVA_PROXY) return;
  window.__NOVA_PROXY = true;
  var PREFIX = '/proxy/__NOVA_ORIGIN__';
  var HOST = '__NOVA_ORIGIN__'.replace(/^\w+:\/\//, '').toLowerCase();
  function fix(u) {
    if (u === null || u === undefined) return u;
    u = String(u);
    if (!u || u.charAt(0) === '#' || u.indexOf(PREFIX) === 0) return u;
    if (/^(data|blob|javascript|mailto|tel|about|ws|wss):/i.test(u)) return u;
    if (/^https?:\/\//i.test(u)) {
      var m = u.match(/^https?:\/\/([^\/?#]+)/i);
      if (m && m[1].toLowerCase().split(':')[0] === HOST) return '/proxy/' + u;
      return u;
    }
    if (u.charAt(0) === '/') return PREFIX + u;
    return u;
  }
  var sattrRaw = Element.prototype.setAttribute;
  try {
    Element.prototype.setAttribute = function (name, value) {
      try {
        var n = String(name).toLowerCase();
        if (n === 'src' || n === 'href' || n === 'action') value = fix(value);
      } catch (e) { }
      return sattrRaw.call(this, name, value);
    };
  } catch (e) { }
  try {
    var xopen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function () {
      var args = Array.prototype.slice.call(arguments);
      if (args.length > 1) args[1] = fix(args[1]);
      return xopen.apply(this, args);
    };
  } catch (e) { }
  try {
    var ofetch = window.fetch;
    window.fetch = function (input, init) {
      try { if (typeof input === 'string') input = fix(input); } catch (e) { }
      return ofetch.call(this, input, init);
    };
  } catch (e) { }
  try {
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var mu = muts[i];
        if (mu.type === 'attributes' && mu.target && mu.target.getAttribute) {
          var n = mu.attributeName;
          if (n === 'src' || n === 'href' || n === 'action') {
            var v = mu.target.getAttribute(n);
            var f = fix(v);
            if (f !== v) { try { sattrRaw.call(mu.target, n, f); } catch (e) { } }
          }
        } else if (mu.type === 'childList' && mu.addedNodes) {
          for (var j = 0; j < mu.addedNodes.length; j++) {
            var node = mu.addedNodes[j];
            if (!node || node.nodeType !== 1) continue;
            var names = ['src', 'href', 'action'];
            for (var k = 0; k < names.length; k++) {
              try {
                if (node.hasAttribute && node.hasAttribute(names[k])) {
                  var v2 = node.getAttribute(names[k]);
                  var f2 = fix(v2);
                  if (f2 !== v2) sattrRaw.call(node, names[k], f2);
                }
              } catch (e) { }
            }
          }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  } catch (e) { }
})();
</script>
'@

function Find-HeaderEnd([byte[]]$b, [int]$count) {
    for ($i = 0; $i -le $count - 4; $i++) {
        if ($b[$i] -eq 13 -and $b[$i + 1] -eq 10 -and $b[$i + 2] -eq 13 -and $b[$i + 3] -eq 10) { return $i }
    }
    return -1
}

function Read-AllBytes([System.IO.Stream]$s) {
    $ms = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 65536
    while (($n = $s.Read($buf, 0, $buf.Length)) -gt 0) { [void]$ms.Write($buf, 0, $n) }
    return $ms.ToArray()
}

function ConvertFrom-GZipBytes([byte[]]$b) {
    try {
        $in = New-Object System.IO.MemoryStream (, $b)
        $gz = New-Object System.IO.Compression.GZipStream ($in, [System.IO.Compression.CompressionMode]::Decompress)
        $out = New-Object System.IO.MemoryStream
        $gz.CopyTo($out)
        $gz.Close()
        return $out.ToArray()
    } catch { return $b }
}

function ConvertFrom-DeflateBytes([byte[]]$b) {
    try {
        $in = New-Object System.IO.MemoryStream (, $b)
        $gz = New-Object System.IO.Compression.DeflateStream ($in, [System.IO.Compression.CompressionMode]::Decompress)
        $out = New-Object System.IO.MemoryStream
        $gz.CopyTo($out)
        $gz.Close()
        return $out.ToArray()
    } catch { return $b }
}

# Set-Cookie 改写：去掉 Domain/Secure/SameSite（在 127.0.0.1 的 http origin 上会被浏览器丢弃），Path 收敛为 /
function Rewrite-SetCookie([string]$c) {
    $keep = @()
    foreach ($p in ($c -split ';')) {
        $t = $p.Trim()
        if (-not $t) { continue }
        if ($t -match '^(?i)path=') { $keep += 'Path=/'; continue }
        if ($t -match '^(?i)(domain|secure|samesite)=?') { continue }
        $keep += $t
    }
    return ($keep -join '; ')
}

# Location 改写：目标站自身的重定向导回代理；外部站点(SSO 等)保持原样
function Rewrite-Location([string]$loc, [string]$hostPort, [string]$scheme) {
    if (-not $loc) { return $loc }
    if ($loc -match '^(https?)://([^/?#]+)(.*)$') {
        $lh = ($Matches[2] -replace ':\d+$', '')
        $th = ($hostPort -replace ':\d+$', '')
        if ($lh -ieq $th) { return '/proxy/' + $loc }
        return $loc
    }
    if ($loc.StartsWith('/')) { return "/proxy/$scheme`://$hostPort$loc" }
    return $loc
}

function Rewrite-Css([string]$css, [string]$origin) {
    $css = [regex]::Replace($css, '(?<!/proxy/)' + [regex]::Escape($origin) + '(?![\w.-])', ('/proxy/' + $origin))
    $css = [regex]::Replace($css, '(?i)url\(\s*([''"]?)/(?!proxy/)', "url(`$1/proxy/$origin/")
    return $css
}

function Rewrite-Html([string]$html, [string]$origin) {
    # 1) 绝对地址（http/https 变体）→ 代理地址；(?<!/proxy/) 防二次改写、(?![\w.-]) 防误匹配更长域名
    $html = [regex]::Replace($html, '(?<!/proxy/)' + [regex]::Escape($origin) + '(?![\w.-])', ('/proxy/' + $origin))
    $alt = if ($origin -like 'https://*') { 'http://' + $origin.Substring(8) } else { 'https://' + $origin.Substring(7) }
    $html = [regex]::Replace($html, '(?<!/proxy/)' + [regex]::Escape($alt) + '(?![\w.-])', ('/proxy/' + $alt))
    # 2) 属性中的根相对路径 → 代理路径（第 3 分组捕获剩余值，整值一并改写）
    $html = [regex]::Replace($html, '(?i)(\s(?:src|href|action|formaction|poster)\s*=\s*)(["''])/(?!proxy/|/)([^"'']*)', {
        param($m)
        $m.Groups[1].Value + $m.Groups[2].Value + '/proxy/' + $origin + '/' + $m.Groups[3].Value + $m.Groups[2].Value
    })
    # 3) 移除原 <base>（其指向会把相对路径解析拉回直连地址）
    $html = [regex]::Replace($html, '(?i)<base\b[^>]*>', '')
    # 4) 字符集声明统一改 utf-8（响应体已按原 charset 解码、按 utf-8 重新编码）
    $html = [regex]::Replace($html, '(?i)(<meta[^>]*charset\s*=\s*["'']?)([\w-]+)', '$1utf-8')
    # 5) 注入前端垫片（动态发出的请求同样走代理）
    $shim = $script:NovaShimTemplate.Replace('__NOVA_ORIGIN__', $origin)
    if ($html -match '(?i)<head\b[^>]*>') {
        $html = [regex]::Replace($html, '(?i)(<head\b[^>]*>)', { param($m) $m.Groups[1].Value + $shim })
    } else {
        $html = $shim + $html
    }
    return $html
}

function Invoke-NovaProxy {
    param($stream, [string]$Method, [string]$Scheme, [string]$HostPort, [string]$PathQuery,
          [System.Collections.Hashtable]$ReqHeaders, [byte[]]$BodyBytes)

    $origin = "$Scheme`://$HostPort"
    try {
        $req = [System.Net.HttpWebRequest]::Create("$origin$PathQuery")
        $req.Method = $Method
        $req.AllowAutoRedirect = $false
        $req.KeepAlive = $false
        $req.Timeout = 20000
        $req.ReadWriteTimeout = 20000
        $req.ServicePoint.Expect100Continue = $false

        # ---- 透传请求头（受限头走专用属性；Accept-Encoding 不传，拿到未压缩体再统一改写）----
        $skip = @('host', 'connection', 'keep-alive', 'content-length', 'transfer-encoding', 'expect', 'range',
                  'if-modified-since', 'accept-encoding', 'upgrade-insecure-requests', 'origin', 'referer',
                  'user-agent', 'accept', 'cookie', 'content-type')
        foreach ($k in $ReqHeaders.Keys) {
            if ($skip -contains $k) { continue }
            foreach ($v in $ReqHeaders[$k]) { try { [void]$req.Headers.Add($k, $v) } catch { } }
        }
        if ($ReqHeaders.ContainsKey('user-agent'))   { try { $req.UserAgent = $ReqHeaders['user-agent'][0] } catch { } }
        if ($ReqHeaders.ContainsKey('accept'))       { try { $req.Accept = $ReqHeaders['accept'][0] } catch { } }
        if ($ReqHeaders.ContainsKey('content-type')) { try { $req.ContentType = $ReqHeaders['content-type'][0] } catch { } }
        if ($ReqHeaders.ContainsKey('cookie'))       { try { [void]$req.Headers.Add('Cookie', ($ReqHeaders['cookie'] -join '; ')) } catch { } }
        try { [void]$req.Headers.Add('Origin', $origin) } catch { }   # 站内来源校验视为目标域自身
        if ($ReqHeaders.ContainsKey('referer')) {
            $r = [regex]::Replace([string]$ReqHeaders['referer'][0], '^https?://[^/]+/proxy/', '')
            if ($r -match '^https?://') { try { $req.Referer = $r } catch { } }
        }

        # ---- 请求体（登录表单等 POST）----
        if ($BodyBytes -and $BodyBytes.Length -gt 0) {
            $req.ContentLength = $BodyBytes.Length
            $rs = $req.GetRequestStream()
            $rs.Write($BodyBytes, 0, $BodyBytes.Length)
            $rs.Close()
        }

        # ---- 响应（4xx/5xx 会以 WebException 抛出，取其 Response 继续回传）----
        $resp = $null
        try { $resp = $req.GetResponse() }
        catch [System.Net.WebException] { if ($_.Exception.Response) { $resp = $_.Exception.Response } }
        if (-not $resp) {
            Send-RawResponse $stream 502 'Bad Gateway' @('Content-Type: text/plain; charset=utf-8') `
                ([Text.Encoding]::UTF8.GetBytes("NovaProxy 无法连接 $origin —— 请确认内网系统可达 / VPN 在线。`n$($_.Exception.Message)"))
            return
        }

        $status = [int]$resp.StatusCode
        $desc = [string]$resp.StatusDescription
        $ctype = [string]$resp.ContentType
        $respEnc = ''
        try { $respEnc = [string]$resp.Headers['Content-Encoding'] } catch { }

        # ---- 响应头改写：剥嵌入限制头，改写 Set-Cookie / Location ----
        $outHeaders = New-Object System.Collections.Generic.List[string]
        foreach ($key in $resp.Headers.AllKeys) {
            $lk = $key.ToLowerInvariant()
            if (@('transfer-encoding', 'connection', 'keep-alive', 'content-length', 'content-encoding',
                  'x-frame-options', 'content-security-policy', 'content-security-policy-report-only',
                  'strict-transport-security', 'x-xss-protection', 'alt-svc', 'server', 'date') -contains $lk) { continue }
            if ($lk -eq 'set-cookie') {
                foreach ($v in $resp.Headers.GetValues($key)) { $outHeaders.Add('Set-Cookie: ' + (Rewrite-SetCookie $v)) }
                continue
            }
            if ($lk -eq 'location') {
                $outHeaders.Add('Location: ' + (Rewrite-Location ([string]$resp.Headers[$key]) $HostPort $Scheme))
                continue
            }
            foreach ($v in $resp.Headers.GetValues($key)) { $outHeaders.Add("${key}: $v") }
        }

        $bytes = Read-AllBytes $resp.GetResponseStream()
        $charset = ''
        try { $charset = [string]$resp.CharacterSet } catch { }   # 必须在 Close() 前取
        $resp.Close()

        # ---- 解压 + 文本内容重写（统一按 UTF-8 回传）----
        if ($respEnc -match 'gzip' -and $bytes.Length -gt 0) { $bytes = ConvertFrom-GZipBytes $bytes }
        elseif ($respEnc -match 'deflate' -and $bytes.Length -gt 0) { $bytes = ConvertFrom-DeflateBytes $bytes }

        $isHtml = $ctype -match 'text/html'
        $isCss = $ctype -match 'text/css'
        $isText = $ctype -match 'json|javascript|ecmascript'
        if (($isHtml -or $isCss -or $isText) -and $bytes.Length -gt 0) {
            $enc = [Text.Encoding]::UTF8
            try { if ($charset) { $enc = [Text.Encoding]::GetEncoding($charset) } } catch { }
            $text = $enc.GetString($bytes)
            if ($isCss) { $text = Rewrite-Css $text $origin }
            elseif ($isHtml) { $text = Rewrite-Html $text $origin }
            else {
                # JSON/JS：只替换绝对地址（页面代码里写死的目标站 URL 导回代理）
                $text = [regex]::Replace($text, '(?<!/proxy/)' + [regex]::Escape($origin) + '(?![\w.-])', ('/proxy/' + $origin))
                $alt2 = if ($origin -like 'https://*') { 'http://' + $origin.Substring(8) } else { 'https://' + $origin.Substring(7) }
                $text = [regex]::Replace($text, '(?<!/proxy/)' + [regex]::Escape($alt2) + '(?![\w.-])', ('/proxy/' + $alt2))
            }
            $bytes = [Text.Encoding]::UTF8.GetBytes($text)
            $ctBase = ($ctype -split ';')[0].Trim()
            if (-not $ctBase) { $ctBase = if ($isHtml) { 'text/html' } else { 'application/octet-stream' } }
            $ct = New-Object System.Collections.Generic.List[string]
            foreach ($h in $outHeaders) { if ($h -notmatch '^(?i)content-type:') { $ct.Add($h) } }
            $ct.Add("Content-Type: $ctBase; charset=utf-8")
            $outHeaders = $ct
        }

        Write-Host "  PROXY  $status  $Method $origin$PathQuery" -ForegroundColor DarkCyan
        if ($Method -eq 'HEAD') { $bytes = [byte[]]@() }
        Send-RawResponse $stream $status $desc $outHeaders $bytes
    } catch {
        Write-Host "  [proxy err] $($_.Exception.Message)" -ForegroundColor DarkYellow
        try {
            Send-RawResponse $stream 502 'Bad Gateway' @('Content-Type: text/plain; charset=utf-8') `
                ([Text.Encoding]::UTF8.GetBytes('NovaProxy error: ' + $_.Exception.Message))
        } catch { }
    }
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $stream = $client.GetStream()
            $stream.ReadTimeout = 15000
            $stream.WriteTimeout = 30000

            # ---- 读取完整请求（头 + 体）：先读到 \r\n\r\n，再按 Content-Length 补齐 ----
            $ms = New-Object System.IO.MemoryStream
            $buf = New-Object byte[] 65536
            $headEnd = -1
            while ($true) {
                $n = $stream.Read($buf, 0, $buf.Length)
                if ($n -le 0) { break }
                [void]$ms.Write($buf, 0, $n)
                $all = $ms.ToArray()
                $headEnd = Find-HeaderEnd $all $all.Length
                if ($headEnd -ge 0) { break }
                if ($ms.Length -gt 65536) { break }
            }
            if ($headEnd -lt 0) { continue }
            $all = $ms.ToArray()
            $headText = [Text.Encoding]::ASCII.GetString($all, 0, $headEnd)
            $lines = $headText -split "`r`n"
            $reqLine = $lines[0]
            if (-not $reqLine) { continue }

            $parts = $reqLine -split '\s+'
            if ($parts.Count -lt 2) { continue }
            $method = $parts[0].ToUpperInvariant()
            $rawTarget = $parts[1]

            $reqHeaders = @{}
            for ($i = 1; $i -lt $lines.Count; $i++) {
                $ci = $lines[$i].IndexOf(':')
                if ($ci -lt 1) { continue }
                $hn = $lines[$i].Substring(0, $ci).Trim().ToLowerInvariant()
                $hv = $lines[$i].Substring($ci + 1).Trim()
                if (-not $reqHeaders.ContainsKey($hn)) { $reqHeaders[$hn] = New-Object System.Collections.Generic.List[string] }
                $reqHeaders[$hn].Add($hv)
            }

            $cl = 0
            if ($reqHeaders.ContainsKey('content-length')) { [void][int]::TryParse($reqHeaders['content-length'][0], [ref]$cl) }
            if ($cl -gt 20MB) {
                Send-RawResponse $stream 413 'Payload Too Large' @('Content-Type: text/plain; charset=utf-8') ([Text.Encoding]::ASCII.GetBytes('413 Payload Too Large'))
                continue
            }
            $bodyStart = $headEnd + 4
            while ($all.Length -lt ($bodyStart + $cl)) {
                $n = $stream.Read($buf, 0, $buf.Length)
                if ($n -le 0) { break }
                [void]$ms.Write($buf, 0, $n)
                $all = $ms.ToArray()
            }
            $bodyLen = $all.Length - $bodyStart
            if ($bodyLen -lt 0) { $bodyLen = 0 }
            $body = New-Object byte[] $bodyLen
            if ($bodyLen -gt 0) { [Array]::Copy($all, $bodyStart, $body, 0, $bodyLen) }

            # ---- 分支一：站点代理 /proxy/<完整URL> ----
            $unescTarget = [Uri]::UnescapeDataString($rawTarget)
            if ($unescTarget -match '^/proxy/(?i)(https?)://([^/]+)(/.*)?$') {
                $scheme = $Matches[1].ToLowerInvariant()
                $hostPort = $Matches[2]
                $pathQuery = $Matches[3]
                if (-not $pathQuery) { $pathQuery = '/' }
                $hname = ($hostPort -replace ':\d+$', '')
                # 本机回环服务（dev server 等）无条件放行：服务器本就只听 127.0.0.1
                $isLoopback = ($hname -in @('127.0.0.1', 'localhost', '[::1]')) -and $scheme -eq 'http'
                if (-not $isLoopback -and ($ProxyAllowedHosts -notcontains $hostPort) -and ($ProxyAllowedHosts -notcontains $hname)) {
                    Write-Host "  PROXY  403  $hostPort （不在代理白名单）" -ForegroundColor DarkYellow
                    Send-RawResponse $stream 403 'Forbidden' @('Content-Type: text/plain; charset=utf-8') `
                        ([Text.Encoding]::UTF8.GetBytes("NovaProxy: '$hostPort' 不在代理白名单（见 start.ps1 的 ProxyAllowedHosts / NOVA_PROXY_HOSTS）"))
                    continue
                }
                Invoke-NovaProxy $stream $method $scheme $hostPort $pathQuery $reqHeaders $body
                continue
            }

            # ---- 分支二：宿主桥接 /host/* ----
            if ($unescTarget -like '/host*') {
                if (Get-Command Invoke-NovaHost -ErrorAction SilentlyContinue) {
                    Invoke-NovaHost $stream $method $unescTarget $reqHeaders $body $Port
                } else {
                    Send-RawResponse $stream 404 'Not Found' @('Content-Type: application/json; charset=utf-8') `
                        ([Text.Encoding]::UTF8.GetBytes('{"ok":false,"error":"宿主桥接未启用"}'))
                }
                continue
            }

            # ---- 分支三：静态文件 ----
            $path = $unescTarget.Split('?')[0]
            if ($path -eq '/' -or $path -eq '\') { $path = '/index.html' }

            # 防目录穿越：解析后必须仍在根目录内
            $full = [System.IO.Path]::GetFullPath((Join-Path $Root ($path.TrimStart('/').Replace('/', '\'))))
            if (-not $full.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
                Write-Host "  403  $path" -ForegroundColor DarkYellow
                Send-RawResponse $stream 403 'Forbidden' @('Content-Type: text/plain; charset=utf-8') ([Text.Encoding]::UTF8.GetBytes('403 Forbidden'))
                continue
            }
            if (-not (Test-Path $full -PathType Leaf)) {
                Write-Host "  404  $path" -ForegroundColor DarkYellow
                Send-RawResponse $stream 404 'Not Found' @('Content-Type: text/plain; charset=utf-8') ([Text.Encoding]::UTF8.GetBytes("404 Not Found: $path"))
                continue
            }

            $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
            $ctype = if ($Mime.ContainsKey($ext)) { $Mime[$ext] } else { 'application/octet-stream' }
            $bytes = [System.IO.File]::ReadAllBytes($full)
            Write-Host "  200  $path"
            Send-RawResponse $stream 200 'OK' @("Content-Type: $ctype", 'Cache-Control: no-cache') $bytes
        }
        catch {
            Write-Host "  [err] $($_.Exception.Message)" -ForegroundColor DarkYellow
        }
        finally {
            try { $client.Close() } catch { }
        }
    }
}
finally {
    try { $listener.Stop() } catch { }
}
