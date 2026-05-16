Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$BaseDir = if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
    $PSScriptRoot
} else {
    Get-Location
}

$form = New-Object System.Windows.Forms.Form
$form.Text = "影视接口测试器"
$form.StartPosition = "CenterScreen"
$form.Size = New-Object System.Drawing.Size(1100, 720)
$form.MinimumSize = New-Object System.Drawing.Size(900, 560)
$form.Add_Shown({
    $form.TopMost = $true
    $form.WindowState = "Normal"
    $form.Activate()
    $form.TopMost = $false
})

$font = New-Object System.Drawing.Font("Microsoft YaHei UI", 10)
$form.Font = $font

$title = New-Object System.Windows.Forms.Label
$title.Text = "可直接粘贴任意文本，工具会自动提取链接。"
$title.AutoSize = $true
$title.Location = New-Object System.Drawing.Point(14, 14)
$form.Controls.Add($title)

$inputBox = New-Object System.Windows.Forms.TextBox
$inputBox.Multiline = $true
$inputBox.ScrollBars = "Both"
$inputBox.WordWrap = $false
$inputBox.Location = New-Object System.Drawing.Point(14, 44)
$inputBox.Size = New-Object System.Drawing.Size(520, 555)
$inputBox.Anchor = "Top,Bottom,Left"
$inputBox.Text = "https://clun.top/fun.json # clun fun"
$form.Controls.Add($inputBox)

$resultBox = New-Object System.Windows.Forms.TextBox
$resultBox.Multiline = $true
$resultBox.ReadOnly = $true
$resultBox.ScrollBars = "Both"
$resultBox.WordWrap = $false
$resultBox.Location = New-Object System.Drawing.Point(550, 44)
$resultBox.Size = New-Object System.Drawing.Size(518, 555)
$resultBox.Anchor = "Top,Bottom,Left,Right"
$form.Controls.Add($resultBox)

$timeoutLabel = New-Object System.Windows.Forms.Label
$timeoutLabel.Text = "超时秒数"
$timeoutLabel.AutoSize = $true
$timeoutLabel.Location = New-Object System.Drawing.Point(14, 620)
$timeoutLabel.Anchor = "Bottom,Left"
$form.Controls.Add($timeoutLabel)

$timeoutInput = New-Object System.Windows.Forms.NumericUpDown
$timeoutInput.Minimum = 1
$timeoutInput.Maximum = 60
$timeoutInput.Value = 8
$timeoutInput.Location = New-Object System.Drawing.Point(84, 616)
$timeoutInput.Size = New-Object System.Drawing.Size(70, 28)
$timeoutInput.Anchor = "Bottom,Left"
$form.Controls.Add($timeoutInput)

$jsonCheck = New-Object System.Windows.Forms.CheckBox
$jsonCheck.Text = "校验 JSON"
$jsonCheck.Checked = $true
$jsonCheck.AutoSize = $true
$jsonCheck.Location = New-Object System.Drawing.Point(174, 618)
$jsonCheck.Anchor = "Bottom,Left"
$form.Controls.Add($jsonCheck)

$loadButton = New-Object System.Windows.Forms.Button
$loadButton.Text = "载入 1.md"
$loadButton.Location = New-Object System.Drawing.Point(292, 612)
$loadButton.Size = New-Object System.Drawing.Size(100, 36)
$loadButton.Anchor = "Bottom,Left"
$form.Controls.Add($loadButton)

$findButton = New-Object System.Windows.Forms.Button
$findButton.Text = "自动查找全部"
$findButton.Location = New-Object System.Drawing.Point(404, 612)
$findButton.Size = New-Object System.Drawing.Size(110, 36)
$findButton.Anchor = "Bottom,Left"
$form.Controls.Add($findButton)

$clearButton = New-Object System.Windows.Forms.Button
$clearButton.Text = "清空"
$clearButton.Location = New-Object System.Drawing.Point(526, 612)
$clearButton.Size = New-Object System.Drawing.Size(80, 36)
$clearButton.Anchor = "Bottom,Left"
$form.Controls.Add($clearButton)

$startButton = New-Object System.Windows.Forms.Button
$startButton.Text = "开始测试"
$startButton.Location = New-Object System.Drawing.Point(618, 612)
$startButton.Size = New-Object System.Drawing.Size(110, 36)
$startButton.Anchor = "Bottom,Left"
$form.Controls.Add($startButton)

$statusLabel = New-Object System.Windows.Forms.Label
$statusLabel.Text = "等待开始"
$statusLabel.AutoSize = $true
$statusLabel.Location = New-Object System.Drawing.Point(746, 620)
$statusLabel.Anchor = "Bottom,Left"
$form.Controls.Add($statusLabel)

function Parse-InputLines {
    param([string]$Text)

    $items = New-Object System.Collections.Generic.List[object]
    $lines = $Text -split "`r?`n"
    $index = 1

    foreach ($line in $lines) {
        $trimmed = $line.Trim()
        if ([string]::IsNullOrWhiteSpace($trimmed)) {
            continue
        }

        $matches = [regex]::Matches($trimmed, 'https?://[^\s<>"'']+')
        foreach ($match in $matches) {
            $url = $match.Value.Trim().TrimEnd(".", ",", ";", ":", ")", "]", "}")
            if ([string]::IsNullOrWhiteSpace($url)) {
                continue
            }

        $name = "接口 $index"
            $commentIndex = $trimmed.IndexOf("#")
            if ($commentIndex -ge 0 -and $commentIndex -lt ($trimmed.Length - 1)) {
                $comment = $trimmed.Substring($commentIndex + 1).Trim()
                if (-not [string]::IsNullOrWhiteSpace($comment)) {
                    $name = $comment
                }
            } elseif ($match.Index -gt 0) {
                $prefix = $trimmed.Substring(0, $match.Index).Trim().TrimEnd(":", "-")
                if (-not [string]::IsNullOrWhiteSpace($prefix)) {
                    $name = $prefix
                }
            }

            $items.Add([PSCustomObject]@{
                Name = $name
                Url = $url
            })
            $index += 1
        }
    }

    return $items
}

function Load-FromMarkdown {
    $path = Join-Path $BaseDir "1.md"
    if (-not (Test-Path -LiteralPath $path)) {
        [System.Windows.Forms.MessageBox]::Show("找不到 1.md", "提示") | Out-Null
        return
    }

    $content = Get-Content -Raw -Encoding UTF8 -LiteralPath $path
    $lines = $content -split "`r?`n"
    $items = New-Object System.Collections.Generic.List[string]
    $name = ""

    foreach ($line in $lines) {
        if ($line -match '^\s*-\s+name:\s*["''](.+)["'']\s*$') {
            $name = $Matches[1]
            continue
        }

        if ($line -match '^\s*path:\s*["''](.+)["'']\s*$') {
            $url = $Matches[1]
            if ([string]::IsNullOrWhiteSpace($name)) {
                $items.Add($url)
            } else {
                $items.Add("$url # $name")
            }
        }
    }

    $inputBox.Text = $items -join [Environment]::NewLine
    $statusLabel.Text = "已载入 $($items.Count) 条"
}

function Find-OnlineApis {
    $headers = @{
        "User-Agent" = "Mozilla/5.0 video-api-finder/1.0"
        "Accept" = "application/vnd.github+json"
    }

    $queries = @(
        "TVBox json",
        "tvbox api.json",
        "影视仓 json",
        "FongMi json",
        "TVBox 配置",
        "影视仓 配置",
        "tvbox.json",
        "FongMi.json",
        "api.json tvbox",
        "config.json tvbox"
    )

    $fileNames = @(
        "tvbox.json",
        "api.json",
        "config.json",
        "index.json",
        "fongmi.json",
        "xc.json",
        "000.json",
        "t4.json",
        "vip.json",
        "vip2.json",
        "js.json"
    )

    $found = New-Object System.Collections.Generic.List[string]
    $seen = @{}

    Add-LocalCandidates -Found $found -Seen $seen

    Add-GitHubCodeSearchCandidates -Queries $queries -FileNames $fileNames -Headers $headers -Found $found -Seen $seen

    foreach ($query in $queries) {
        $statusLabel.Text = "正在查找: $query"
        [System.Windows.Forms.Application]::DoEvents()

        try {
            $searchUrl = "https://api.github.com/search/repositories?q=$([uri]::EscapeDataString($query))&sort=updated&order=desc&per_page=15"
            $searchResult = Invoke-RestMethod -Uri $searchUrl -Headers $headers -TimeoutSec 15
        } catch {
            continue
        }

        foreach ($repo in $searchResult.items) {
            $repoName = [string]$repo.full_name
            $branch = [string]$repo.default_branch
            if ([string]::IsNullOrWhiteSpace($repoName) -or [string]::IsNullOrWhiteSpace($branch)) {
                continue
            }

            $statusLabel.Text = "扫描仓库: $repoName"
            [System.Windows.Forms.Application]::DoEvents()

            try {
                $treeUrl = "https://api.github.com/repos/$repoName/git/trees/$branch`?recursive=1"
                $tree = Invoke-RestMethod -Uri $treeUrl -Headers $headers -TimeoutSec 20
            } catch {
                continue
            }

            foreach ($item in $tree.tree) {
                if ($item.type -ne "blob") {
                    continue
                }

                $path = [string]$item.path
                $leaf = [System.IO.Path]::GetFileName($path).ToLowerInvariant()
                if ($fileNames -notcontains $leaf) {
                    continue
                }

                $rawUrl = "https://raw.githubusercontent.com/$repoName/$branch/$path"
                if ($seen.ContainsKey($rawUrl)) {
                    continue
                }

                $seen[$rawUrl] = $true
                $found.Add("$rawUrl # GitHub - $repoName/$path")

                $proxyUrl = Convert-ToChinaFriendlyUrl -Url $rawUrl
                if (-not $seen.ContainsKey($proxyUrl)) {
                    $seen[$proxyUrl] = $true
                    $found.Add("$proxyUrl # GitHub代理 - $repoName/$path")
                }

                if ($found.Count -ge 200) {
                    return $found
                }
            }
        }
    }

    return $found
}

function Add-GitHubCodeSearchCandidates {
    param(
        [array]$Queries,
        [array]$FileNames,
        [hashtable]$Headers,
        [System.Collections.Generic.List[string]]$Found,
        [hashtable]$Seen
    )

    foreach ($fileName in $FileNames) {
        foreach ($query in $Queries) {
            if ($Found.Count -ge 200) {
                return
            }

            $statusLabel.Text = "搜索文件: $fileName"
            [System.Windows.Forms.Application]::DoEvents()

            try {
                $codeQuery = "$query filename:$fileName"
                $searchUrl = "https://api.github.com/search/code?q=$([uri]::EscapeDataString($codeQuery))&sort=indexed&order=desc&per_page=10"
                $searchResult = Invoke-RestMethod -Uri $searchUrl -Headers $Headers -TimeoutSec 20
            } catch {
                continue
            }

            foreach ($item in $searchResult.items) {
                $repoName = [string]$item.repository.full_name
                $branch = [string]$item.repository.default_branch
                $path = [string]$item.path
                if ([string]::IsNullOrWhiteSpace($repoName) -or [string]::IsNullOrWhiteSpace($branch) -or [string]::IsNullOrWhiteSpace($path)) {
                    continue
                }

                $rawUrl = "https://raw.githubusercontent.com/$repoName/$branch/$path"
                if (-not $Seen.ContainsKey($rawUrl)) {
                    $Seen[$rawUrl] = $true
                    $Found.Add("$rawUrl # GitHub文件 - $repoName/$path")
                }

                $proxyUrl = Convert-ToChinaFriendlyUrl -Url $rawUrl
                if (-not $Seen.ContainsKey($proxyUrl)) {
                    $Seen[$proxyUrl] = $true
                    $Found.Add("$proxyUrl # GitHub文件代理 - $repoName/$path")
                }

                if ($Found.Count -ge 200) {
                    return
                }
            }
        }
    }
}

function Add-LocalCandidates {
    param(
        [System.Collections.Generic.List[string]]$Found,
        [hashtable]$Seen
    )

    $path = Join-Path $BaseDir "1.md"
    if (-not (Test-Path -LiteralPath $path)) {
        return
    }

    $content = Get-Content -Raw -Encoding UTF8 -LiteralPath $path
    $matches = [regex]::Matches($content, 'https?://[^\s<>"'']+')
    foreach ($match in $matches) {
        $url = $match.Value.Trim().TrimEnd(".", ",", ";", ":", ")", "]", "}")
        if ([string]::IsNullOrWhiteSpace($url) -or $Seen.ContainsKey($url)) {
            continue
        }

        $Seen[$url] = $true
        $Found.Add("$url # 本地候选")

        $proxyUrl = Convert-ToChinaFriendlyUrl -Url $url
        if ($proxyUrl -ne $url -and -not $Seen.ContainsKey($proxyUrl)) {
            $Seen[$proxyUrl] = $true
            $Found.Add("$proxyUrl # 本地候选代理")
        }
    }
}

function Convert-ToChinaFriendlyUrl {
    param([string]$Url)

    if ($Url.StartsWith("https://raw.githubusercontent.com/")) {
        return "https://gh-proxy.org/$Url"
    }

    return $Url
}

function Test-OneUrl {
    param(
        [string]$Url,
        [int]$TimeoutSeconds,
        [bool]$RequireJson
    )

    try {
        $response = Invoke-WebRequest -Uri $Url -Method Get -TimeoutSec $TimeoutSeconds -UseBasicParsing -Headers @{
            "User-Agent" = "Mozilla/5.0 video-api-test/1.0"
        }

        if ($response.StatusCode -ne 200) {
            return "失败 HTTP $($response.StatusCode)"
        }

        if ($RequireJson) {
            try {
                $null = $response.Content | ConvertFrom-Json
            } catch {
                return "失败 不是合法 JSON"
            }
        }

        return "可用"
    } catch {
        return "失败 $($_.Exception.Message)"
    }
}

$loadButton.Add_Click({
    Load-FromMarkdown
})

$findButton.Add_Click({
    $findButton.Enabled = $false
    $startButton.Enabled = $false
    $resultBox.Clear()
    $statusLabel.Text = "正在自动查找全部..."
    [System.Windows.Forms.Application]::DoEvents()

    $found = Find-OnlineApis
    if ($found.Count -eq 0) {
        $statusLabel.Text = "未找到接口"
        [System.Windows.Forms.MessageBox]::Show("没有找到接口，可能是网络限制或 GitHub 限流。", "提示") | Out-Null
    } else {
        $inputBox.Text = $found -join [Environment]::NewLine
        $statusLabel.Text = "找到 $($found.Count) 条，点击开始测试"
    }

    $findButton.Enabled = $true
    $startButton.Enabled = $true
})

$clearButton.Add_Click({
    $inputBox.Clear()
    $resultBox.Clear()
    $statusLabel.Text = "已清空"
})

$startButton.Add_Click({
    $items = Parse-InputLines -Text $inputBox.Text
    if ($items.Count -eq 0) {
        [System.Windows.Forms.MessageBox]::Show("请先粘贴接口。", "提示") | Out-Null
        return
    }

    $startButton.Enabled = $false
    $resultBox.Clear()
    $passCount = 0
    $failCount = 0
    $timeout = [int]$timeoutInput.Value
    $requireJson = [bool]$jsonCheck.Checked

    for ($i = 0; $i -lt $items.Count; $i++) {
        $item = $items[$i]
        $statusLabel.Text = "测试中 $($i + 1)/$($items.Count)"
        [System.Windows.Forms.Application]::DoEvents()

        $result = Test-OneUrl -Url $item.Url -TimeoutSeconds $timeout -RequireJson $requireJson
        if ($result -eq "可用") {
            $passCount += 1
            $resultBox.AppendText("[可用] $($item.Name)  $($item.Url)$([Environment]::NewLine)$([Environment]::NewLine)")
        } else {
            $failCount += 1
        }

        [System.Windows.Forms.Application]::DoEvents()
    }

    $statusLabel.Text = "完成，可用 $passCount，不可用 $failCount"
    $startButton.Enabled = $true
})

[void]$form.ShowDialog()
