# ============================================================
# NovaOS 宿主桥接 API（/host/*）—— 由 start.ps1 点源加载
#   让 NovaOS 读写真实磁盘目录、在真实 shell 中执行命令。
#   安全：
#     · 服务器只监听 127.0.0.1；
#     · 请求必须带自定义头 X-Nova-Host（跨站简单请求无法伪造，非简单请求会触发
#       预检而本服务不回 CORS 头，浏览器直接拦下）；
#     · 带 Origin 时必须与本服务地址一致；
#     · 设了环境变量 NOVA_HOST_TOKEN 时，还需 X-Nova-Token 与之相同；
#     · 设了环境变量 NOVA_HOST_ROOTS（分号/逗号分隔目录）时，fs 路径与 exec/job
#       工作目录必须落在其一内，越界 403（未设置 = 不限制，仅适合个人开发机）。
#   端点：
#     GET  /host/ping            → { ok, version, platform, home }
#     POST /host/fs   { op, ... } → list / stat / read / write / mkdir / rm / rename
#     POST /host/exec { cmdline, cwd, timeoutMs } → { ok, code, stdout, stderr, timedOut }
#     POST /host/job  { op: start|poll|cancel|list, ... } → 流式任务：start 立即返回 jobId，
#                       poll 取增量输出（{ done, code, timedOut, out, err }），cancel 杀进程树，
#                       list 列出当前任务表（{ jobs: [{ jobId, cmdline, cwd, ageSec, done }] }）
#     POST /host/ports { }          → 本机 TCP LISTEN 端口（{ ports: [{ port, address, pid, proc }] }）
#     POST /host/toolchains { }     → JDK / Node / Maven / Gradle / IDEA 扫描与最近 IDEA 项目
#     POST /host/idea-runs { path } → 读取项目 .idea/workspace.xml 与 runConfigurations/*.xml
#     POST /host/db { engine, ... } → 通过 Node(sqlite) / JDBC 执行数据库操作
# ============================================================

$NovaHostMaxRead = 64MB      # 单个文件读取上限
$NovaHostMaxOutput = 2MB     # 命令输出上限（超出截断）
$global:NovaHostJobs = @{}   # jobId → 任务记录（流式任务跨请求存活）

# ---- 允许根目录白名单 ----
# NOVA_HOST_ROOTS：分号/逗号分隔的目录列表。设置后 /host/fs 的所有路径、
# /host/exec·job 的 cwd 都必须落在其中之一内，越界一律 403。
# 未设置 = 不限制（向后兼容，仅适合个人开发机）。
$global:NovaHostRoots = $null
if ($env:NOVA_HOST_ROOTS) {
    $global:NovaHostRoots = @($env:NOVA_HOST_ROOTS -split '[,;]' | ForEach-Object {
        $t = $_.Trim().TrimEnd('\', '/')
        if ($t) { try { [System.IO.Path]::GetFullPath($t) } catch { } }
    } | Where-Object { $_ })
    if (-not $global:NovaHostRoots.Count) { $global:NovaHostRoots = $null }
}

function Test-NovaPathAllowed([string]$p) {
    if (-not $global:NovaHostRoots) { return $true }
    $full = ''
    try { $full = [System.IO.Path]::GetFullPath($p) } catch { return $false }
    foreach ($r in $global:NovaHostRoots) {
        if ($full -eq $r -or $full.StartsWith($r + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    return $false
}

function Send-NovaJson($stream, [int]$code, [string]$desc, $obj) {
    $json = $obj | ConvertTo-Json -Depth 6 -Compress
    Send-RawResponse $stream $code $desc @('Content-Type: application/json; charset=utf-8', 'Cache-Control: no-store') ([Text.Encoding]::UTF8.GetBytes($json))
}

function Test-NovaHostAuth($reqHeaders, [int]$Port) {
    if (-not $reqHeaders.ContainsKey('x-nova-host')) { return $false }
    if ($reqHeaders.ContainsKey('origin')) {
        $origin = $reqHeaders['origin'][0]
        $allowed = @("http://127.0.0.1:$Port", "http://localhost:$Port")
        if ($allowed -notcontains $origin) { return $false }
    }
    $token = $env:NOVA_HOST_TOKEN
    if ($token) {
        if (-not $reqHeaders.ContainsKey('x-nova-token')) { return $false }
        if ($reqHeaders['x-nova-token'][0] -ne $token) { return $false }
    }
    return $true
}

function Get-NovaUtcMs($utc) {
    return [int64]($utc - [datetime]'1970-01-01').TotalMilliseconds
}

function Get-NovaEntry([string]$p) {
    $full = [System.IO.Path]::GetFullPath($p)
    if (Test-Path -LiteralPath $full -PathType Container) {
        $di = New-Object System.IO.DirectoryInfo $full
        return @{
            type = 'dir'; size = [int64]0
            modified = (Get-NovaUtcMs $di.LastWriteTimeUtc)
            hidden = (($di.Attributes -band [System.IO.FileAttributes]::Hidden) -ne 0)
        }
    }
    if (Test-Path -LiteralPath $full -PathType Leaf) {
        $fi = New-Object System.IO.FileInfo $full
        return @{
            type = 'file'; size = [int64]$fi.Length
            modified = (Get-NovaUtcMs $fi.LastWriteTimeUtc)
            hidden = (($fi.Attributes -band [System.IO.FileAttributes]::Hidden) -ne 0)
        }
    }
    return $null
}

function Invoke-NovaHostFs($stream, $req) {
    $op = [string]$req.op
    foreach ($k in @('path', 'from', 'to')) {
        $v = [string]$req.$k
        if ($v -and -not (Test-NovaPathAllowed $v)) {
            Write-Host "  HOST  403   $op $v （越出 NOVA_HOST_ROOTS）" -ForegroundColor Red
            Send-NovaJson $stream 403 'Forbidden' @{ ok = $false; error = "路径越出允许根目录（NOVA_HOST_ROOTS）: $v" }; return
        }
    }
    try {
        switch ($op) {
            'list' {
                $p = [System.IO.Path]::GetFullPath([string]$req.path)
                if (-not (Test-Path -LiteralPath $p -PathType Container)) {
                    Send-NovaJson $stream 404 'Not Found' @{ ok = $false; error = "目录不存在: $p" }; return
                }
                $di = New-Object System.IO.DirectoryInfo $p
                $entries = New-Object System.Collections.ArrayList
                foreach ($fi in $di.EnumerateFileSystemInfos()) {
                    $isDir = $fi -is [System.IO.DirectoryInfo]
                    [void]$entries.Add(@{
                        name = $fi.Name
                        type = $(if ($isDir) { 'dir' } else { 'file' })
                        size = $(if ($isDir) { [int64]0 } else { [int64]$fi.Length })
                        modified = (Get-NovaUtcMs $fi.LastWriteTimeUtc)
                        hidden = (($fi.Attributes -band [System.IO.FileAttributes]::Hidden) -ne 0)
                    })
                }
                Write-Host "  HOST  list  $p"
                Send-NovaJson $stream 200 'OK' @{ ok = $true; path = $p; entries = $entries }
            }
            'stat' {
                $p = [System.IO.Path]::GetFullPath([string]$req.path)
                $e = Get-NovaEntry $p
                if (-not $e) { Send-NovaJson $stream 404 'Not Found' @{ ok = $false; error = "路径不存在: $p" }; return }
                Send-NovaJson $stream 200 'OK' @{ ok = $true; entry = $e }
            }
            'read' {
                $p = [System.IO.Path]::GetFullPath([string]$req.path)
                if (-not (Test-Path -LiteralPath $p -PathType Leaf)) {
                    Send-NovaJson $stream 404 'Not Found' @{ ok = $false; error = "文件不存在: $p" }; return
                }
                $len = (New-Object System.IO.FileInfo $p).Length
                if ($len -gt $NovaHostMaxRead) {
                    Send-NovaJson $stream 413 'Payload Too Large' @{ ok = $false; error = "文件过大（$len 字节，上限 $NovaHostMaxRead）" }; return
                }
                $bytes = [System.IO.File]::ReadAllBytes($p)
                Send-NovaJson $stream 200 'OK' @{ ok = $true; path = $p; size = $bytes.Length; base64 = [Convert]::ToBase64String($bytes) }
            }
            'write' {
                $p = [System.IO.Path]::GetFullPath([string]$req.path)
                $dir = [System.IO.Path]::GetDirectoryName($p)
                if ($dir -and -not (Test-Path -LiteralPath $dir -PathType Container)) {
                    [void](New-Item -ItemType Directory -Path $dir -Force)
                }
                if ($req.base64) { $bytes = [Convert]::FromBase64String([string]$req.base64) }
                else { $bytes = [Text.Encoding]::UTF8.GetBytes([string]$req.text) }
                [System.IO.File]::WriteAllBytes($p, $bytes)
                Write-Host "  HOST  write $p ($($bytes.Length) 字节)"
                Send-NovaJson $stream 200 'OK' @{ ok = $true; path = $p; size = $bytes.Length }
            }
            'mkdir' {
                $p = [System.IO.Path]::GetFullPath([string]$req.path)
                [void](New-Item -ItemType Directory -Path $p -Force)
                Send-NovaJson $stream 200 'OK' @{ ok = $true; path = $p }
            }
            'rm' {
                $p = [System.IO.Path]::GetFullPath([string]$req.path)
                if (Test-Path -LiteralPath $p) {
                    Write-Host "  HOST  rm    $p" -ForegroundColor DarkYellow
                    Remove-Item -LiteralPath $p -Recurse -Force
                }
                Send-NovaJson $stream 200 'OK' @{ ok = $true; path = $p }
            }
            'rename' {
                $from = [System.IO.Path]::GetFullPath([string]$req.from)
                $to = [System.IO.Path]::GetFullPath([string]$req.to)
                if (Test-Path -LiteralPath $to) {
                    Send-NovaJson $stream 409 'Conflict' @{ ok = $false; error = "目标已存在: $to" }; return
                }
                if (Test-Path -LiteralPath $from -PathType Container) { [System.IO.Directory]::Move($from, $to) }
                else { [System.IO.File]::Move($from, $to) }
                Send-NovaJson $stream 200 'OK' @{ ok = $true; from = $from; to = $to }
            }
            default {
                Send-NovaJson $stream 400 'Bad Request' @{ ok = $false; error = "未知操作: $op" }
            }
        }
    } catch {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = $_.Exception.Message }
    }
}

function Invoke-NovaHostExec($stream, $req) {
    $cmdline = [string]$req.cmdline
    if (-not $cmdline.Trim()) {
        Send-NovaJson $stream 400 'Bad Request' @{ ok = $false; error = '缺少 cmdline' }; return
    }
    $cwd = $null
    if ($req.cwd) {
        $c = [string]$req.cwd
        if (-not (Test-NovaPathAllowed $c)) {
            Write-Host "  HOST  403   exec cwd $c （越出 NOVA_HOST_ROOTS）" -ForegroundColor Red
            Send-NovaJson $stream 403 'Forbidden' @{ ok = $false; error = "工作目录越出允许根目录（NOVA_HOST_ROOTS）: $c" }; return
        }
        if (Test-Path -LiteralPath $c -PathType Container) { $cwd = (Resolve-Path -LiteralPath $c).Path }
    }
    # timeoutMs=0 表示不设超时（长期运行的 dev server / 端口转发），需由客户端取消
    $timeout = 120000
    if ($null -ne $req.timeoutMs -and "$($req.timeoutMs)" -ne '') {
        $parsedTimeout = 0
        if ([int]::TryParse([string]$req.timeoutMs, [ref]$parsedTimeout)) { $timeout = $parsedTimeout }
    }
    if ($timeout -le 0) { $timeout = 0 }
    elseif ($timeout -lt 1000) { $timeout = 1000 }
    elseif ($timeout -gt 600000) { $timeout = 600000 }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    if ($env:OS -eq 'Windows_NT') { $psi.FileName = 'cmd.exe'; $psi.Arguments = '/d /c ' + $cmdline }
    else { $psi.FileName = '/bin/sh'; $psi.Arguments = '-c ' + $cmdline }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardInput = $true
    if ($cwd) { $psi.WorkingDirectory = $cwd }

    $outMs = New-Object System.IO.MemoryStream
    $errMs = New-Object System.IO.MemoryStream
    $timedOut = $false
    $code = -1
    Write-Host "  HOST  exec  $cmdline" -ForegroundColor Cyan
    try {
        $proc = New-Object System.Diagnostics.Process
        $proc.StartInfo = $psi
        [void]$proc.Start()
        $proc.StandardInput.Close()
        $outTask = $proc.StandardOutput.BaseStream.CopyToAsync($outMs)
        $errTask = $proc.StandardError.BaseStream.CopyToAsync($errMs)
        if (-not $proc.WaitForExit($timeout)) {
            $timedOut = $true
            if ($env:OS -eq 'Windows_NT') { try { & taskkill /T /F /PID $proc.Id 2>$null | Out-Null } catch { } }
            try { $proc.Kill() } catch { }
            try { $proc.WaitForExit(3000) | Out-Null } catch { }
        } else {
            $code = $proc.ExitCode
        }
        try { $outTask.Wait(3000) | Out-Null } catch { }
        try { $errTask.Wait(3000) | Out-Null } catch { }
    } catch {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = "无法启动命令: $($_.Exception.Message)" }
        return
    }

    $outBytes = $outMs.ToArray()
    $errBytes = $errMs.ToArray()
    $truncated = $false
    if ($outBytes.Length -gt $NovaHostMaxOutput) { $outBytes = $outBytes[0..($NovaHostMaxOutput - 1)]; $truncated = $true }
    if ($errBytes.Length -gt $NovaHostMaxOutput) { $errBytes = $errBytes[0..($NovaHostMaxOutput - 1)]; $truncated = $true }

    Send-NovaJson $stream 200 'OK' @{
        ok = $true
        code = $code
        stdout = (Convert-NovaBytesToText $outBytes)
        stderr = (Convert-NovaBytesToText $errBytes)
        timedOut = $timedOut
        truncated = $truncated
    }
}

function Convert-NovaBytesToText([byte[]]$b) {
    if (-not $b -or $b.Length -eq 0) { return '' }
    $utf8 = New-Object System.Text.UTF8Encoding($false, $true)   # 严格模式：非法序列抛异常
    try { return $utf8.GetString($b) } catch { return [Text.Encoding]::Default.GetString($b) }
}

# ============================================================
# 流式任务（/host/job）
#   进程输出重定向到临时文件，服务端记住已读偏移；poll 只回传新增部分，
#   这样长命令（npm install / 测试）可以边跑边看，Ctrl+C 也能真正杀掉进程树。
# ============================================================

# 末尾不完整的 UTF-8 序列要留到下次 poll，否则分块处会出现乱码。返回需回退的字节数（0 = 完整）
function Get-NovaIncompleteUtf8Tail([byte[]]$b) {
    $n = $b.Length
    for ($i = 1; $i -le 3 -and $i -le $n; $i++) {
        $c = $b[$n - $i]
        if ($c -lt 0x80) { return 0 }
        if ($c -ge 0xC0) {
            if ($c -ge 0xF0) { $need = 3 } elseif ($c -ge 0xE0) { $need = 2 } else { $need = 1 }
            if (($i - 1) -lt $need) { return $i }
            return 0
        }
    }
    return 0
}

# 从 $from 起读取新增输出：@{ text; next }
function Get-NovaJobText([string]$path, [int64]$from, [bool]$final) {
    if (-not (Test-Path -LiteralPath $path)) { return @{ text = ''; next = $from } }
    try {
        $len = (New-Object System.IO.FileInfo $path).Length
        if ($len -le $from) { return @{ text = ''; next = $from } }
        $take = [int][Math]::Min($len - $from, $NovaHostMaxOutput)
        $fs = New-Object System.IO.FileStream($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try {
            [void]$fs.Seek($from, [System.IO.SeekOrigin]::Begin)
            $buf = New-Object byte[] $take
            $read = $fs.Read($buf, 0, $take)
        } finally { $fs.Close() }
        if ($read -le 0) { return @{ text = ''; next = $from } }
        if ($read -lt $take) { $buf = $buf[0..($read - 1)] }
        $used = $read
        if (-not $final) {
            $back = Get-NovaIncompleteUtf8Tail $buf
            if ($back -gt 0) { $used = $read - $back; $buf = $buf[0..($used - 1)] }
        }
        if ($used -le 0) { return @{ text = ''; next = $from } }
        return @{ text = (Convert-NovaBytesToText $buf); next = ($from + $used) }
    } catch {
        # 子进程正占着文件（共享冲突）等下次 poll 再试，偏移不动就不会丢输出
        return @{ text = ''; next = $from }
    }
}

function Stop-NovaJobProcess($job) {
    try {
        if ($env:OS -eq 'Windows_NT') { & taskkill /T /F /PID $job.proc.Id 2>$null | Out-Null }
        else { try { $job.proc.Kill() } catch { } }
    } catch { }
    try { $job.proc.WaitForExit(3000) | Out-Null } catch { }
}

function Remove-NovaJob([string]$id) {
    $job = $global:NovaHostJobs[$id]
    if (-not $job) { return }
    foreach ($t in @($job.outTask, $job.errTask)) { try { [void]$t.Wait(2000) } catch { } }
    foreach ($fs in @($job.outFs, $job.errFs)) { try { $fs.Close() } catch { } }
    foreach ($f in @($job.out, $job.err)) {
        try { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } catch { }
    }
    $global:NovaHostJobs.Remove($id)
}

# 客户端不再轮询的任务（关窗/刷新）不能让进程一直跑：超过 30 分钟的强制收尾
function Remove-NovaStaleJobs {
    $now = Get-Date
    foreach ($id in @($global:NovaHostJobs.Keys)) {
        $job = $global:NovaHostJobs[$id]
        if (($now - $job.started).TotalMinutes -gt 30) { Stop-NovaJobProcess $job; Remove-NovaJob $id }
    }
}

function Invoke-NovaHostJobStart($stream, $req) {
    Remove-NovaStaleJobs
    $cmdline = [string]$req.cmdline
    if (-not $cmdline.Trim()) {
        Send-NovaJson $stream 400 'Bad Request' @{ ok = $false; error = '缺少 cmdline' }; return
    }
    $cwd = $null
    if ($req.cwd) {
        $c = [string]$req.cwd
        if (-not (Test-NovaPathAllowed $c)) {
            Write-Host "  HOST  403   job cwd $c （越出 NOVA_HOST_ROOTS）" -ForegroundColor Red
            Send-NovaJson $stream 403 'Forbidden' @{ ok = $false; error = "工作目录越出允许根目录（NOVA_HOST_ROOTS）: $c" }; return
        }
        if (Test-Path -LiteralPath $c -PathType Container) { $cwd = (Resolve-Path -LiteralPath $c).Path }
    }
    $timeout = 120000
    if ($req.timeoutMs) { [void][int]::TryParse([string]$req.timeoutMs, [ref]$timeout) }
    if ($timeout -lt 1000) { $timeout = 1000 }
    if ($timeout -gt 600000) { $timeout = 600000 }

    $id = [Guid]::NewGuid().ToString('N').Substring(0, 12)
    $outFile = Join-Path ([System.IO.Path]::GetTempPath()) "nova-job-$id.out"
    $errFile = Join-Path ([System.IO.Path]::GetTempPath()) "nova-job-$id.err"

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    if ($env:OS -eq 'Windows_NT') { $psi.FileName = 'cmd.exe'; $psi.Arguments = '/d /c ' + $cmdline }
    else { $psi.FileName = '/bin/sh'; $psi.Arguments = '-c ' + $cmdline }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardInput = $true
    if ($cwd) { $psi.WorkingDirectory = $cwd }

    try {
        $proc = New-Object System.Diagnostics.Process
        $proc.StartInfo = $psi
        [void]$proc.Start()
        $proc.StandardInput.Close()   # 不给子进程留 stdin，避免 pause 之类命令把任务挂到超时
        # 输出经异步泵落盘（bufferSize=1 不缓冲，慢命令也能边跑边看）；
        # 文件以 ReadWrite 共享打开，poll 才能在子进程还在写的时候读增量
        $outFs = New-Object System.IO.FileStream($outFile, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::ReadWrite, 1)
        $errFs = New-Object System.IO.FileStream($errFile, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::ReadWrite, 1)
        $outTask = $proc.StandardOutput.BaseStream.CopyToAsync($outFs)
        $errTask = $proc.StandardError.BaseStream.CopyToAsync($errFs)
    } catch {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = "无法启动命令: $($_.Exception.Message)" }
        return
    }
    $global:NovaHostJobs[$id] = @{
        proc = $proc; out = $outFile; err = $errFile
        outFs = $outFs; errFs = $errFs; outTask = $outTask; errTask = $errTask
        outPos = [int64]0; errPos = [int64]0
        started = (Get-Date); timeoutMs = $timeout
        done = $false; code = -1; timedOut = $false
        cmdline = $cmdline; cwd = $cwd
    }
    Write-Host "  HOST  job   $id  $cmdline" -ForegroundColor Cyan
    Send-NovaJson $stream 200 'OK' @{ ok = $true; jobId = $id }
}

function Invoke-NovaHostJobPoll($stream, $req) {
    $id = [string]$req.jobId
    $job = $global:NovaHostJobs[$id]
    if (-not $job) {
        Send-NovaJson $stream 404 'Not Found' @{ ok = $false; error = "任务不存在或已回收: $id" }; return
    }
    if (-not $job.done) {
        if ($job.proc.HasExited) {
            $job.done = $true
            try { $job.code = $job.proc.ExitCode } catch { $job.code = -1 }
            if ($null -eq $job.code) { $job.code = -1 }
            # 进程已退出，但异步泵可能还压着最后一段输出：等它落盘再读
            try { [void]$job.outTask.Wait(3000); [void]$job.errTask.Wait(3000) } catch { }
        } elseif ($job.timeoutMs -gt 0 -and (((Get-Date) - $job.started).TotalMilliseconds -gt $job.timeoutMs)) {
            $job.done = $true; $job.timedOut = $true
            Stop-NovaJobProcess $job
            try { [void]$job.outTask.Wait(2000); [void]$job.errTask.Wait(2000) } catch { }
        }
    }
    $o = Get-NovaJobText $job.out $job.outPos $job.done
    $job.outPos = $o.next
    $e = Get-NovaJobText $job.err $job.errPos $job.done
    $job.errPos = $e.next
    Send-NovaJson $stream 200 'OK' @{
        ok = $true; done = $job.done; code = $job.code; timedOut = $job.timedOut
        out = $o.text; err = $e.text
    }
    if ($job.done) { Remove-NovaJob $id }   # 客户端看到 done 后不再轮询
}

function Invoke-NovaHostJobCancel($stream, $req) {
    $id = [string]$req.jobId
    $job = $global:NovaHostJobs[$id]
    if (-not $job) {
        Send-NovaJson $stream 404 'Not Found' @{ ok = $false; error = "任务不存在或已回收: $id" }; return
    }
    if (-not $job.done) {
        $job.done = $true; $job.code = -1
        Stop-NovaJobProcess $job
    }
    Send-NovaJson $stream 200 'OK' @{ ok = $true }
}

function Invoke-NovaHostJob($stream, $req) {
    switch ([string]$req.op) {
        'start' { Invoke-NovaHostJobStart $stream $req }
        'poll' { Invoke-NovaHostJobPoll $stream $req }
        'cancel' { Invoke-NovaHostJobCancel $stream $req }
        'list' { Invoke-NovaHostJobList $stream }
        default { Send-NovaJson $stream 400 'Bad Request' @{ ok = $false; error = "未知任务操作: $($req.op)" } }
    }
}

function Invoke-NovaHostJobList($stream) {
    Remove-NovaStaleJobs
    $list = New-Object System.Collections.ArrayList
    foreach ($id in @($global:NovaHostJobs.Keys)) {
        $job = $global:NovaHostJobs[$id]
        if (-not $job) { continue }
        $alive = $false
        try { $alive = -not $job.proc.HasExited } catch { }
        [void]$list.Add(@{
            jobId = $id
            cmdline = [string]$job.cmdline
            cwd = [string]$job.cwd
            startedMs = (Get-NovaUtcMs $job.started.ToUniversalTime())
            ageSec = [int](((Get-Date) - $job.started).TotalSeconds)
            done = [bool]$job.done
            running = $alive
        })
    }
    Send-NovaJson $stream 200 'OK' @{ ok = $true; jobs = $list }
}

# 本机 TCP LISTEN 端口：Get-NetTCPConnection 优先，缺失时回落 netstat -ano
function Get-NovaListeningPorts {
    $rows = New-Object System.Collections.ArrayList
    $seen = @{}
    $add = {
        param([string]$addr, [int]$port, [int]$procId)
        $key = "$addr`:$port"
        if ($seen.ContainsKey($key)) { return }
        $seen[$key] = $true
        $pname = ''
        try { $pname = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName } catch { }
        [void]$rows.Add(@{ port = $port; address = $addr; pid = $procId; proc = [string]$pname })
    }
    $got = $false
    try {
        foreach ($c in (Get-NetTCPConnection -State Listen -ErrorAction Stop)) {
            & $add ([string]$c.LocalAddress) ([int]$c.LocalPort) ([int]$c.OwningProcess)
        }
        $got = $true
    } catch { }
    if (-not $got) {
        try {
            foreach ($ln in (& netstat -ano 2>$null)) {
                if ($ln -match '^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)') {
                    $addr = $Matches[1]; $procId = [int]$Matches[2]
                    if ($addr -match '^(.+):(\d+)$') { & $add $Matches[1] ([int]$Matches[2]) $procId }
                }
            }
        } catch { }
    }
    return ,$rows
}

function Invoke-NovaHostPorts($stream) {
    try {
        $ports = Get-NovaListeningPorts
        Send-NovaJson $stream 200 'OK' @{ ok = $true; ports = @($ports) }
    } catch {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = $_.Exception.Message }
    }
}

# ---- Node 辅助进程（工具链扫描 / IDEA / 数据库） ----
function Find-NovaHostAgent {
    $candidates = @()
    if ($Root) { $candidates += (Join-Path $Root 'tools\host-agent.mjs') }
    if ($PSScriptRoot) {
        $candidates += (Join-Path $PSScriptRoot 'host-agent.mjs')
        $candidates += (Join-Path $PSScriptRoot 'tools\host-agent.mjs')
    }
    foreach ($p in $candidates) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
    return $null
}

function Invoke-NovaHostAgent($stream, [string]$Action, $Payload, [int]$TimeoutMs = 120000) {
    $agent = Find-NovaHostAgent
    if (-not $agent) {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = '缺少 tools/host-agent.mjs' }; return
    }
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $nodeCmd) {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = '未找到 Node.js（宿主桥接的新工具需要 Node）' }; return
    }
    if ($TimeoutMs -lt 1000) { $TimeoutMs = 1000 }
    if ($TimeoutMs -gt 600000) { $TimeoutMs = 600000 }
    $base64 = if ($Payload) { $Payload | ConvertTo-Json -Depth 12 -Compress } else { '{}' }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $nodeCmd.Path
    $psi.Arguments = '"' + $agent + '" ' + $Action
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $outMs = New-Object System.IO.MemoryStream
    $errMs = New-Object System.IO.MemoryStream
    try {
        $proc = New-Object System.Diagnostics.Process
        $proc.StartInfo = $psi
        [void]$proc.Start()
        $bytes = [Text.Encoding]::UTF8.GetBytes($base64)
        $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $proc.StandardInput.BaseStream.Flush()
        $proc.StandardInput.Close()
        $outTask = $proc.StandardOutput.BaseStream.CopyToAsync($outMs)
        $errTask = $proc.StandardError.BaseStream.CopyToAsync($errMs)
        if (-not $proc.WaitForExit($TimeoutMs)) {
            if ($env:OS -eq 'Windows_NT') { try { & taskkill /T /F /PID $proc.Id 2>$null | Out-Null } catch { } }
            try { $proc.Kill() } catch { }
            Send-NovaJson $stream 504 'Gateway Timeout' @{ ok = $false; error = "宿主工具执行超时（$($Action)）" }; return
        }
        try { $outTask.Wait(5000) | Out-Null } catch { }
        try { $errTask.Wait(5000) | Out-Null } catch { }
    } catch {
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = "无法执行宿主工具: $($_.Exception.Message)" }; return
    }
    $text = [Text.Encoding]::UTF8.GetString($outMs.ToArray()).Trim()
    $errText = [Text.Encoding]::UTF8.GetString($errMs.ToArray()).Trim()
    try { $result = $text | ConvertFrom-Json } catch {
        $hint = if ($errText) { $errText.Substring(0, [Math]::Min(400, $errText.Length)) } else { $text.Substring(0, [Math]::Min(400, $text.Length)) }
        Send-NovaJson $stream 500 'Internal Server Error' @{ ok = $false; error = "宿主工具返回的不是合法 JSON: $hint" }; return
    }
    Send-NovaJson $stream 200 'OK' $result
}

function Invoke-NovaHost($stream, [string]$Method, [string]$Target, $reqHeaders, [byte[]]$Body, [int]$Port) {
    if (-not (Test-NovaHostAuth $reqHeaders $Port)) {
        Send-NovaJson $stream 403 'Forbidden' @{ ok = $false; error = '宿主桥接请求未通过校验（缺 X-Nova-Host 头 / Origin 不匹配 / 令牌错误）' }
        return
    }
    $path = $Target.Split('?')[0]
    if ($Method -eq 'OPTIONS') { Send-RawResponse $stream 405 'Method Not Allowed' @('Allow: GET, POST') $null; return }

    if ($path -eq '/host/ping') {
        $userHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $env:HOME }
        Send-NovaJson $stream 200 'OK' @{
            ok = $true; version = 2; features = @('toolchains', 'idea-runs', 'db')
            platform = $(if ($env:OS -eq 'Windows_NT') { 'win32' } else { 'posix' })
            home = $userHome
        }
        return
    }

    if ($Method -ne 'POST') { Send-RawResponse $stream 405 'Method Not Allowed' @('Allow: POST') $null; return }

    $text = if ($Body -and $Body.Length) { [Text.Encoding]::UTF8.GetString($Body) } else { '{}' }
    $req = $null
    try { $req = $text | ConvertFrom-Json } catch {
        $preview = if ($text.Length -gt 120) { $text.Substring(0, 120) } else { $text }
        Send-NovaJson $stream 400 'Bad Request' @{ ok = $false; error = "请求体不是合法 JSON: $preview" }
        return
    }
    if (-not $req) { $req = New-Object psobject }

    if ($path -eq '/host/fs') { Invoke-NovaHostFs $stream $req; return }
    if ($path -eq '/host/exec') { Invoke-NovaHostExec $stream $req; return }
    if ($path -eq '/host/job') { Invoke-NovaHostJob $stream $req; return }
    if ($path -eq '/host/ports') { Invoke-NovaHostPorts $stream; return }
    if ($path -eq '/host/toolchains') { Invoke-NovaHostAgent $stream 'toolchains' @{} 60000; return }
    if ($path -eq '/host/idea-runs') {
        if ($req.path -and -not (Test-NovaPathAllowed ([string]$req.path))) {
            Send-NovaJson $stream 403 'Forbidden' @{ ok = $false; error = "项目路径越出允许根目录（NOVA_HOST_ROOTS）: $($req.path)" }; return
        }
        Invoke-NovaHostAgent $stream 'idea-runs' @{ path = [string]$req.path } 60000; return
    }
    if ($path -eq '/host/db') {
        foreach ($f in @('file', 'driverJar')) {
            $val = $req.$f
            if ($val -and -not (Test-NovaPathAllowed ([string]$val))) {
                Send-NovaJson $stream 403 'Forbidden' @{ ok = $false; error = "数据库路径越出允许根目录（NOVA_HOST_ROOTS）: $val" }; return
            }
        }
        Invoke-NovaHostAgent $stream 'db' $req 180000; return
    }
    Send-NovaJson $stream 404 'Not Found' @{ ok = $false; error = "未知桥接端点: $path" }
}
