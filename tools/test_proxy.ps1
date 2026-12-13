# ============================================================
# 代理链路回归测试：mock 上游 + start.ps1 /proxy 全链路断言
#   用法: powershell -NoProfile -ExecutionPolicy Bypass -File tools\test_proxy.ps1
#   断言: 头剥离 / Set-Cookie 改写 / 相对与绝对地址改写 / 垫片注入 /
#         GBK 转码 / 302 改写 / POST 透传 / 白名单拒绝
# ============================================================
param(
    [int]$MockPort = 18999,
    [int]$NovaPort = 8199
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$mock = $null
$nova = $null
$fail = 0
function Assert([string]$name, [bool]$cond, [string]$detail = '') {
    if ($cond) { Write-Host "  PASS  $name" -ForegroundColor Green }
    else { $script:fail++; Write-Host "  FAIL  $name  $detail" -ForegroundColor Red }
}

function Get-Resp([string]$url, [string]$method = 'GET', [byte[]]$payload = $null) {
    $r = [System.Net.HttpWebRequest]::Create($url)
    $r.Method = $method
    $r.Timeout = 15000
    $r.AllowAutoRedirect = $false
    if ($payload) {
        $r.ContentType = 'text/plain; charset=utf-8'
        $r.ContentLength = $payload.Length
        $s = $r.GetRequestStream()
        $s.Write($payload, 0, $payload.Length)
        $s.Close()
    }
    try { $resp = $r.GetResponse() } catch [System.Net.WebException] { if ($_.Exception.Response) { $resp = $_.Exception.Response } else { throw } }
    $ms = New-Object System.IO.MemoryStream
    $resp.GetResponseStream().CopyTo($ms)
    $resp.GetResponseStream().Close()
    $h = @{}
    foreach ($k in $resp.Headers.AllKeys) { $h[$k.ToLowerInvariant()] = $resp.Headers[$k] }
    [pscustomobject]@{ Status = [int]$resp.StatusCode; Headers = $h; Body = [Text.Encoding]::UTF8.GetString($ms.ToArray()) }
}

try {
    # ---- 启动 mock 上游与 NovaOS 服务器 ----
    $mock = Start-Process powershell -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $here 'mock_upstream.ps1'), '-Port', "$MockPort") -PassThru -WindowStyle Hidden
    $env:NOVA_PROXY_HOSTS = "127.0.0.1:$MockPort"
    $nova = Start-Process powershell -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $here '..\start.ps1'), '-Port', "$NovaPort", '-NoBrowser') -PassThru -WindowStyle Hidden

    $up1 = $false; $up2 = $false
    for ($i = 0; $i -lt 30 -and -not ($up1 -and $up2); $i++) {
        if (-not $up1) { try { $null = (New-Object System.Net.Sockets.TcpClient('127.0.0.1', $MockPort)).Close(); $up1 = $true } catch { } }
        if (-not $up2) { try { $null = (New-Object System.Net.Sockets.TcpClient('127.0.0.1', $NovaPort)).Close(); $up2 = $true } catch { } }
        if (-not ($up1 -and $up2)) { Start-Sleep -Milliseconds 500 }
    }
    Assert 'mock-upstream-up' $up1
    Assert 'nova-server-up' $up2

    # ---- 静态服务回归 ----
    $root = Get-Resp "http://127.0.0.1:$NovaPort/"
    Assert 'static-root-200' ($root.Status -eq 200 -and $root.Body -match 'NovaOS')

    # ---- 代理 HTML ----
    $origin = "http://127.0.0.1:$MockPort"
    $h = Get-Resp "http://127.0.0.1:$NovaPort/proxy/$origin/"
    Assert 'proxy-html-200' ($h.Status -eq 200)
    Assert 'proxy-xfo-stripped' (-not $h.Headers['x-frame-options'])
    Assert 'proxy-csp-stripped' (-not $h.Headers['content-security-policy'])
    $ck = [string]$h.Headers['set-cookie']
    Assert 'proxy-cookie-rewritten' ($ck -match 'SID=abc123; Path=/; HttpOnly' -and $ck -notmatch 'Secure|Domain')
    Assert 'proxy-rel-attr-rewritten' ($h.Body.Contains("/proxy/$origin/p2"))
    Assert 'proxy-abs-rewritten' ($h.Body.Contains("/proxy/$origin/abs"))
    Assert 'proxy-script-src-rewritten' ($h.Body.Contains("src=`"/proxy/$origin/app.js`""))
    Assert 'proxy-shim-injected' ($h.Body.Contains('data-nova-proxy'))
    Assert 'proxy-charset-to-utf8' ($h.Body -match 'charset="utf-8"')
    Assert 'proxy-gbk-decoded' ($h.Body.Contains('MOCK-中文-首页'))

    # ---- 302 重定向改写 ----
    $red = Get-Resp "http://127.0.0.1:$NovaPort/proxy/$origin/red"
    Assert 'proxy-302-status' ($red.Status -eq 302)
    Assert 'proxy-302-location' ([string]$red.Headers['location'] -eq "/proxy/$origin/p2")

    # ---- JS 透传：根相对路径保持原样（运行时由注入的垫片改写，见 fix()）----
    $js = Get-Resp "http://127.0.0.1:$NovaPort/proxy/$origin/app.js"
    Assert 'proxy-js-passthrough' ($js.Status -eq 200 -and $js.Body.Contains("fetch('/api/x')"))

    # ---- POST 请求体透传 ----
    $pb = [Text.Encoding]::UTF8.GetBytes('hello-nova')
    $echo = Get-Resp "http://127.0.0.1:$NovaPort/proxy/$origin/echo" 'POST' $pb
    Assert 'proxy-post-passthrough' ($echo.Status -eq 200 -and $echo.Body -eq 'hello-nova')

    # ---- 白名单外主机拒绝 ----
    $evil = Get-Resp "http://127.0.0.1:$NovaPort/proxy/http://evil.example.com/"
    Assert 'proxy-whitelist-403' ($evil.Status -eq 403)

    # ---- JSON 绝对地址改写 ----
    $api = Get-Resp "http://127.0.0.1:$NovaPort/proxy/$origin/api/x"
    Assert 'proxy-json-200' ($api.Status -eq 200 -and $api.Body.Contains('API-中文'))
}
catch {
    $fail++
    Write-Host "  FAIL  test-runner: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    foreach ($proc in @($mock, $nova)) {
        if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch { } }
    }
}

Write-Host ''
if ($fail -eq 0) { Write-Host 'ALL PROXY TESTS PASSED' -ForegroundColor Green }
else { Write-Host "$fail TEST(S) FAILED" -ForegroundColor Red; exit 1 }
