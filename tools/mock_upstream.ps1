# ============================================================
# 测试桩：模拟一个"设置 X-Frame-Options 的内网系统"（TcpListener 版，
#         HttpListener 在非管理员下会因 URL ACL 拒绝监听）
#   - 返回 GBK 编码 HTML（验证代理的字符集转码）
#   - 附带 X-Frame-Options / CSP frame-ancestors（验证代理剥头）
#   - Set-Cookie 带 Domain/Secure/SameSite（验证代理改写）
#   - /red 302 相对重定向（验证 Location 改写）
#   - /app.js 引用 /api/x（验证 JS 内根相对路径改写）
#   - /echo 原样回显 POST 体（验证请求体透传）
# 用法: powershell -File tools\mock_upstream.ps1 -Port 18999
# ============================================================
param([int]$Port = 18999)

$ErrorActionPreference = 'Stop'
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
Write-Host "mock upstream on 127.0.0.1:$Port"

function Find-HeaderEnd([byte[]]$b, [int]$count) {
    for ($i = 0; $i -le $count - 4; $i++) {
        if ($b[$i] -eq 13 -and $b[$i + 1] -eq 10 -and $b[$i + 2] -eq 13 -and $b[$i + 3] -eq 10) { return $i }
    }
    return -1
}

function Send-Mock($stream, [int]$code, [string]$reason, [string]$ctype, [byte[]]$body, [string[]]$extra = @()) {
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append("HTTP/1.1 $code $reason`r`n")
    [void]$sb.Append("Content-Type: $ctype`r`n")
    foreach ($h in $extra) { [void]$sb.Append($h).Append("`r`n") }
    $len = 0; if ($body) { $len = $body.Length }
    [void]$sb.Append("Content-Length: $len`r`nConnection: close`r`n`r`n")
    $hb = [Text.Encoding]::ASCII.GetBytes($sb.ToString())
    $stream.Write($hb, 0, $hb.Length)
    if ($body -and $body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
    $stream.Flush()
}

function Html([string]$s, [Text.Encoding]$enc) { return $enc.GetBytes($s) }

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $stream = $client.GetStream()
            $stream.ReadTimeout = 5000
            $ms = New-Object System.IO.MemoryStream
            $buf = New-Object byte[] 8192
            $headEnd = -1
            while ($true) {
                $n = $stream.Read($buf, 0, $buf.Length)
                if ($n -le 0) { break }
                [void]$ms.Write($buf, 0, $n)
                $all = $ms.ToArray()
                $headEnd = Find-HeaderEnd $all $all.Length
                if ($headEnd -ge 0) { break }
                if ($ms.Length -gt 32768) { break }
            }
            if ($headEnd -lt 0) { continue }
            $all = $ms.ToArray()
            $head = [Text.Encoding]::ASCII.GetString($all, 0, $headEnd)
            $lines = $head -split "`r`n"
            $parts = $lines[0] -split '\s+'
            if ($parts.Count -lt 2) { continue }
            $method = $parts[0].ToUpperInvariant()
            $path = ([Uri]::UnescapeDataString($parts[1])).Split('?')[0]

            # 请求体（/echo 用）
            $cl = 0
            foreach ($l in $lines) { if ($l -match '(?i)^content-length:\s*(\d+)') { $cl = [int]$Matches[1] } }
            $bodyStart = $headEnd + 4
            while ($all.Length -lt ($bodyStart + $cl)) {
                $n = $stream.Read($buf, 0, $buf.Length)
                if ($n -le 0) { break }
                [void]$ms.Write($buf, 0, $n)
                $all = $ms.ToArray()
            }
            $reqBody = ''
            $bodyLen = $all.Length - $bodyStart
            if ($bodyLen -gt 0) { $reqBody = [Text.Encoding]::UTF8.GetString($all, $bodyStart, $bodyLen) }

            if ($path -eq '/') {
                $gbk = [Text.Encoding]::GetEncoding('gbk')
                $html = "<!DOCTYPE html><html><head><meta charset=`"gbk`"><title>MOCK</title></head><body><h1>MOCK-中文-首页</h1><a href=`"/p2`">rel</a><script src=`"/app.js`"></script><a href=`"http://127.0.0.1:$Port/abs`">abs</a></body></html>"
                Send-Mock $stream 200 'OK' 'text/html; charset=gbk' (Html $html $gbk) @('Set-Cookie: SID=abc123; Domain=127.0.0.1; Path=/deep; Secure; HttpOnly', "Content-Security-Policy: frame-ancestors 'self'")
            }
            elseif ($path -eq '/p2') {
                Send-Mock $stream 200 'OK' 'text/html; charset=utf-8' (Html '<html><head><meta charset="utf-8"></head><body>P2-OK</body></html>' ([Text.Encoding]::UTF8))
            }
            elseif ($path -eq '/red') {
                Send-Mock $stream 302 'Found' 'text/plain' ([byte[]]@()) @('Location: /p2')
            }
            elseif ($path -eq '/app.js') {
                Send-Mock $stream 200 'OK' 'text/javascript; charset=utf-8' (Html "fetch('/api/x').then(function(r){return r.json()}).then(function(d){document.title = d.ok});" ([Text.Encoding]::UTF8))
            }
            elseif ($path -eq '/api/x') {
                Send-Mock $stream 200 'OK' 'application/json; charset=utf-8' (Html '{"ok":"API-中文"}' ([Text.Encoding]::UTF8))
            }
            elseif ($path -eq '/echo') {
                Send-Mock $stream 200 'OK' 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($reqBody))
            }
            else {
                Send-Mock $stream 404 'Not Found' 'text/plain' ([Text.Encoding]::ASCII.GetBytes('mock-404'))
            }
        } catch {
            Write-Host "mock err: $($_.Exception.Message)"
        } finally {
            try { $client.Close() } catch { }
        }
    }
} finally {
    try { $listener.Stop() } catch { }
}
