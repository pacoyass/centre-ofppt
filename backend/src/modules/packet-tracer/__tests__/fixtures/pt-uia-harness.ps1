<#
    Harness for the UIA `FindFirst` helper in `pt-automation.ps1`.

    Packet Tracer is never launched, and the real script's main body is never
    executed. Two techniques keep that true:

      1. The functions under test are extracted from the **shipped file** with
         PowerShell's own AST parser and dot-sourced individually, so the harness
         tests the real code rather than a copy that could drift.
      2. The one check that runs the whole script passes a `-ScriptSourcePath` that
         does not exist, so it fails at `SCRIPT_SOURCE_MISSING` before the branch
         that would read the Packet Tracer process list. That branch is the only
         place the script touches a live application.

    Emits one JSON object so the calling test asserts on data, not on console text.
#>

param([string]$ScriptPath)

$ErrorActionPreference = 'Stop'
$checks = [ordered]@{}

# ── Extract the functions from the real file ─────────────────────────────
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    $ScriptPath, [ref]$null, [ref]$parseErrors)

if ($parseErrors.Count -gt 0) {
    @{ parseErrors = @($parseErrors | ForEach-Object { $_.Message }) } |
        ConvertTo-Json -Depth 4 -Compress
    exit 1
}

$definitions = @{}
foreach ($f in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    $definitions[$f.Name] = $f.Extent.Text
}

$checks.functionsFound = @($definitions.Keys | Sort-Object)

foreach ($name in @('New-Condition', 'Set-UiaStep', 'Add-UiaNote', 'Find-UiaElement', 'Get-Submenu')) {
    if ($definitions.ContainsKey($name)) {
        . ([scriptblock]::Create($definitions[$name]))
    }
}
$checks.helperLoaded = [bool](Get-Command Find-UiaElement -ErrorAction SilentlyContinue)
# Asserted rather than assumed: an earlier revision of this harness omitted
# `New-Condition`, and `Get-Submenu` then failed with `CommandNotFoundException`
# instead of the COM error under test — a green check for the wrong reason.
$checks.functionsLoaded = @(
    @('New-Condition', 'Set-UiaStep', 'Add-UiaNote', 'Find-UiaElement', 'Get-Submenu') |
        Where-Object { -not (Get-Command $_ -ErrorAction SilentlyContinue) }
)

# `Get-Submenu` builds its own `PropertyCondition`, so it needs the two UIA aliases
# the main script defines. Loading these assemblies touches no application — they
# are the Windows UI Automation client libraries.
Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$checks.uiaTypesLoaded = ($null -ne $AE -and $null -ne $TS)

# ── A real .NET type, so a throw becomes MethodInvocationException ───────
# A PowerShell function or ScriptMethod would not reproduce the failure mode that
# attempt 4 hit; a compiled method that throws does.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class FakeUiaNode
{
    public object Found;
    public bool ThrowOnFind;

    public object FindFirst(object scope, object condition)
    {
        if (ThrowOnFind) throw new COMException("HRESULT E_FAIL from a COM component.");
        return Found;
    }

    public object UnrelatedMethod()
    {
        throw new InvalidOperationException("unrelated failure");
    }
}
"@

# 1. a successful search returns the original result ---------------------
$node = New-Object FakeUiaNode
$sentinel = New-Object object
$node.Found = $sentinel
$node.ThrowOnFind = $false
$returned = Find-UiaElement -Root $node -Scope 's' -Condition 'c' -Step 'ok:step'
$checks.successReturnsOriginal = [object]::ReferenceEquals($returned, $sentinel)
$checks.successStepRecorded = ($script:UiaStep -eq 'ok:step')

# 2 + 3. a COM exception returns $null and names the step ----------------
$boom = New-Object FakeUiaNode
$boom.ThrowOnFind = $true
$script:UiaNotes = $null
$failed = Find-UiaElement -Root $boom -Scope 's' -Condition 'c' -Step 'app-window:menu-bar'
$checks.comFailureReturnsNull = ($null -eq $failed)
$checks.noteRecorded = ($script:UiaNotes.Count -ge 1)
$checks.noteMentionsStep = ($script:UiaNotes[0] -like 'app-window:menu-bar ::*')
$checks.noteMentionsComType = ($script:UiaNotes[0] -match 'COMException|MethodInvocationException')
$checks.lastStepIsTheFailedOne = ($script:UiaStep -eq 'app-window:menu-bar')
$checks.noteIsBoundedAndShort = ($script:UiaNotes[0].Length -lt 400)

# a null root is an ordinary state, not a failure to report --------------
$script:UiaNotes = $null
$checks.nullRootReturnsNull = ($null -eq (Find-UiaElement -Root $null -Scope 's' -Condition 'c' -Step 'null:step'))
$checks.nullRootRecordsNoNote = ($null -eq $script:UiaNotes -or $script:UiaNotes.Count -eq 0)

# 6. an unrelated exception is NOT swallowed ----------------------------
# The handler must be scoped to the one `FindFirst` call, not to the object.
$unrelatedPropagated = $false
try { $null = $node.UnrelatedMethod() } catch { $unrelatedPropagated = $true }
$checks.unrelatedMethodStillThrows = $unrelatedPropagated

# ...and the helper does not suppress a throw from the code around it.
$aroundPropagated = $false
try {
    $null = Find-UiaElement -Root $node -Scope 's' -Condition 'c' -Step 'around:step'
    throw [System.InvalidOperationException]::new('after the helper')
} catch { $aroundPropagated = $true }
$checks.codeAroundHelperStillThrows = $aroundPropagated

# 5. a rejected search still follows the caller's retry logic ------------
# `Get-Submenu` loops on a null result; a thrown COM failure must land in the same
# path rather than escaping. Two attempts keeps the check quick.
$submenuReturned = 'unset'
$submenuError = $null
try {
    $submenuReturned = Get-Submenu -MenuItem $boom -Step 'extensions-menu:popup' -Attempts 2
} catch {
    $submenuReturned = $null
    $submenuError = "$($_.Exception.GetType().Name): $($_.Exception.Message)"
}
$checks.retrySurvivesComFailure = ($null -eq $submenuReturned)
$checks.retryError = $submenuError
# The step must survive as the *submenu* search, which is the whole point: the
# caller's retry loop ran, and the reported step is the search it was retrying.
$checks.retryRecordedStep = ($script:UiaStep -eq 'extensions-menu:popup')
$checks.retryRecordedNotes = ($script:UiaNotes -ne $null -and $script:UiaNotes.Count -ge 1)
$checks.retryNoteMentionsCom = ($script:UiaNotes.Count -ge 1 -and $script:UiaNotes[$script:UiaNotes.Count - 1] -match 'COMException|MethodInvocationException')

# ── 4. every FindFirst in Open-ModuleEditor goes through the helper ─────
$openBody = $definitions['Open-ModuleEditor']
$openAst = [System.Management.Automation.Language.Parser]::ParseInput($openBody, [ref]$null, [ref]$null)
$directFindFirst = @(
    $openAst.FindAll({
        param($n)
        $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and
        $n.Member.Value -eq 'FindFirst'
    }, $true)
)
$helperCalls = @(
    $openAst.FindAll({
        param($n)
        $n -is [System.Management.Automation.Language.CommandAst] -and
        $n.GetCommandName() -eq 'Find-UiaElement'
    }, $true)
)
$checks.openModuleEditorDirectFindFirstCount = $directFindFirst.Count
$checks.openModuleEditorHelperCallCount = $helperCalls.Count

# the step names the helper is given inside Open-ModuleEditor.
# `-Step 'x'` parses as a CommandParameterAst followed by a separate argument
# element — `CommandParameterAst.Argument` is only populated for `-Step:x`.
$steps = New-Object System.Collections.ArrayList
foreach ($call in $helperCalls) {
    $elements = @($call.CommandElements)
    for ($i = 0; $i -lt $elements.Count - 1; $i++) {
        if ($elements[$i] -is [System.Management.Automation.Language.CommandParameterAst] -and
            $elements[$i].ParameterName -eq 'Step') {
            $null = $steps.Add($elements[$i + 1].Extent.Text.Trim("'"))
        }
    }
}
# Reported in source order, not sorted: the order *is* the navigation sequence,
# so a reordering that breaks the flow is visible here.
$checks.openModuleEditorSteps = @($steps)

# ── the outer catch, asserted statically ────────────────────────────────
# It cannot be exercised dynamically here: the only way to reach it is with a live
# Packet Tracer, which means driving the application. So the properties that matter
# are read off the real source instead. A mutation removing the step from the debug
# string — the exact regression attempt 4's report was rewritten to prevent — is
# caught by these, not by the runtime checks above.
$catchClauses = @(
    $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CatchClauseAst] }, $true) |
        ForEach-Object { $_.Extent.Text }
)
$adapterCatch = @($catchClauses | Where-Object { $_ -match 'ADAPTER_EXCEPTION' })
$checks.adapterCatchFound = ($adapterCatch.Count -eq 1)
$checks.outerCatchIncludesStep = ($adapterCatch.Count -eq 1 -and $adapterCatch[0] -match '\$script:UiaStep')
$checks.outerCatchKeepsExceptionType = ($adapterCatch.Count -eq 1 -and $adapterCatch[0] -match 'GetType\(\)\.Name')

$sourceText = [System.IO.File]::ReadAllText($ScriptPath)
$checks.assignsLastStep = ($sourceText -match '\$result\.lastStep\s*=\s*\$script:UiaStep')
$checks.assignsUiaNotes = ($sourceText -match '\$result\.uiaNotes\s*=\s*@\(\$script:UiaNotes\)')
$checks.declaresBothFields = (
    $sourceText -match 'lastStep\s*=\s*\$null' -and $sourceText -match 'uiaNotes\s*=\s*@\(\)'
)

# ── 7 + 8. the real script's JSON, without touching Packet Tracer ───────
# A missing script source is the earliest exit, so the process list is never read.
$missing = Join-Path ([System.IO.Path]::GetTempPath()) 'topos-absent-script-source.js'
if (Test-Path -LiteralPath $missing) { Remove-Item -LiteralPath $missing -Force }

$raw = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $ScriptPath `
    -ScriptSourcePath $missing `
    -OutputDirectory ([System.IO.Path]::GetTempPath()) `
    -TimeoutSeconds 5 `
    -ModuleName 'TOPOS PA2B' 2>$null

$checks.rawOutputIsOneLine = (@($raw).Count -eq 1)
$parsed = $null
try { $parsed = ($raw | Out-String).Trim() | ConvertFrom-Json } catch { }

if ($parsed) {
    $checks.jsonParses = $true
    $checks.jsonCode = $parsed.code
    $checks.jsonHasLastStepField = ($parsed.PSObject.Properties.Name -contains 'lastStep')
    $checks.jsonHasUiaNotesField = ($parsed.PSObject.Properties.Name -contains 'uiaNotes')
    # backwards compatible: every original field is still present
    $checks.jsonKeepsOriginalFields = @(
        @('ok', 'code', 'message', 'moduleState', 'injectedLength', 'debug') |
            Where-Object { $parsed.PSObject.Properties.Name -notcontains $_ }
    ).Count -eq 0
    $checks.jsonAllFields = @($parsed.PSObject.Properties.Name | Sort-Object)
} else {
    $checks.jsonParses = $false
    $checks.jsonRaw = ($raw | Out-String).Trim().Substring(0, [Math]::Min(300, ($raw | Out-String).Trim().Length))
}

$checks | ConvertTo-Json -Depth 5 -Compress
