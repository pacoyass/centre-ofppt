<#
.SYNOPSIS
    Drives Packet Tracer's Script Module: open the module, inject the generated
    script, save it, and start it.

.DESCRIPTION
    This is the Windows half of the Packet Tracer adapter. It is deliberately
    PowerShell and deliberately dumb: it performs UI Automation, and everything it
    learns is written to stdout as one JSON object for `adapter/index.js` to parse.

    ## Why UI Automation at all

    There is no supported API to create or start a Script Module programmatically.
    The Java `ScriptModule` interface exposes `stop()` and getters and no start or
    load, and `.pts` files are encrypted so they cannot be authored as text. The
    module must therefore be created once, by a person, through
    `Extensions → Scripting → New PT Script Module`, and this script drives the
    *existing* module from then on. That one-time registration is the accepted
    setup step (decision D13); it is not repeated per exam.

    ## What the investigation established, and what this relies on

    - `ValuePattern.SetValue` **does** reach the Qt document model and survives
      `Save`. An earlier conclusion that it did not was a wrong read of the Debug
      Dialog, not a real limitation.
    - The Debug Dialog's `m_debugTE` is a `QTextBrowser`; its text is only
      readable through `Text.Pattern`. Its `Name` property only ever holds the
      placeholder "Debug Messages".
    - Menu navigation must be re-discovered from the window root each time and
      each submenu must be verified before continuing; holding element references
      across an expanded menu reliably fails.
    - Packet Tracer exits unprompted. It did so three times during the
      investigation. The result therefore must not depend on this process staying
      alive — the runtime script writes its measurements into the saved file's
      name, and the orchestrator reads the directory afterwards.

    ## Parameters

    -ScriptSourcePath  File containing the JavaScript to inject.
    -OutputDirectory   Directory the module saves its artifact into.
    -TimeoutSeconds    How long to wait for the module to report it started.

    ## Output contract

    One JSON object on stdout:

        { ok, code, message, moduleState, injectedLength, debug }

    `code` is a stable identifier the orchestrator maps to a teacher-facing
    sentence. No path is included in `message`.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ScriptSourcePath,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [int]$TimeoutSeconds = 180,
    [string]$ModuleName = 'TOPOS PA2B'
)

$ErrorActionPreference = 'Continue'

Add-Type -AssemblyName UIAutomationClient  -ErrorAction Stop
Add-Type -AssemblyName UIAutomationTypes   -ErrorAction Stop
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue

$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]

function New-Condition([object]$property, [object]$value) {
    New-Object System.Windows.Automation.PropertyCondition($property, $value)
}

<#
    Step tracking and a resilient wrapper around `FindFirst`.

    Attempt 4 failed with `ADAPTER_EXCEPTION` and nothing else to go on. A UIA
    `FindFirst` threw a terminating `MethodInvocationException` — HRESULT `E_FAIL`
    from a COM component — and every call site in `Open-ModuleEditor` guards with
    `if (-not $x) { continue }`. That guard handles a **null return**, not a
    **throw**, so the exception skipped it entirely and unwound to the outer catch,
    which reports the generic code and says nothing about *which* search failed.

    `Find-UiaElement` closes both gaps. It contains the throw and returns `$null`,
    so the caller's existing retry/continue logic runs exactly as it does for a
    search that simply found nothing; and it records the step it was performing, so
    the next failure names itself.

    Deliberately **not** a global replacement: only the searches in the module-open
    navigation are wrapped, because that is the path that failed and the only one
    whose call sites all share the same unwrapped shape.
#>
$script:UiaStep = $null

function Set-UiaStep([string]$Step) {
    $script:UiaStep = $Step
}

function Add-UiaNote([string]$Step, [string]$Detail) {
    # Self-initialising so the function also works when a harness dot-sources it
    # on its own, with the script body above never executed.
    if ($null -eq $script:UiaNotes) {
        $script:UiaNotes = New-Object System.Collections.ArrayList
    }
    # Bounded: a COM description is long and localized, and a retrying caller can
    # produce one note per attempt.
    if ($script:UiaNotes.Count -ge 8) { return }
    $null = $script:UiaNotes.Add("$Step :: $Detail")
}

function Find-UiaElement {
    param(
        [object]$Root,
        [object]$Scope,
        [object]$Condition,
        [string]$Step
    )

    Set-UiaStep $Step

    # A null root is the ordinary result of a `Get-PtWindow` that timed out, not a
    # failure to report.
    if ($null -eq $Root) { return $null }

    try {
        # Exactly one statement. Whatever is caught below therefore came from this
        # `FindFirst` and nothing else — the handler cannot swallow an unrelated
        # error from the navigation around it.
        return $Root.FindFirst($Scope, $Condition)
    } catch {
        # Recorded, then converted into the `$null` the caller already handles.
        # The exception type is kept, so an unexpected failure stays visible
        # instead of hiding behind a familiar one.
        Add-UiaNote -Step $Step -Detail "$($_.Exception.GetType().Name): $($_.Exception.Message)"
        return $null
    }
}

<#
    Finds a Packet Tracer top-level window by class, retrying briefly.

    A single read races the Qt event loop: the window exists but its automation
    peer is not published yet. Six attempts at 600 ms covers the observed worst
    case without ever blocking indefinitely.
#>
function Get-PtWindow {
    param([int]$ProcessId, [string]$ClassName, [int]$Attempts = 8)

    # Recorded from the real class name rather than a hand-written label, so the
    # four windows this searches for stay distinguishable without inventing names:
    # window:CAppWindow, window:CScriptingInterface, window:CConfigScriptModules,
    # window:CDebugDialog.
    Set-UiaStep "window:$ClassName"

    for ($i = 0; $i -lt $Attempts; $i++) {
        try {
            foreach ($window in $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
                if ($window.Current.ProcessId -eq $ProcessId -and $window.Current.ClassName -eq $ClassName) {
                    return $window
                }
            }
        } catch { }
        Start-Sleep -Milliseconds 600
    }
    return $null
}

<#
    Collapses every expanded menu item under a window.

    Menus stay open between UIA calls, and an open menu makes the menu bar
    temporarily unfindable — the single most common cause of the navigation
    failures seen during the investigation.
#>
function Close-OpenMenus {
    param([object]$RootWindow)

    try {
        foreach ($element in $RootWindow.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
            try {
                $pattern = $null
                if ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
                    if ($pattern.Current.ExpandCollapseState -eq 'Expanded') { $pattern.Collapse() }
                }
            } catch { }
        }
    } catch { }
}

<#
    Waits for a menu item's popup, which appears as a child once expanded.

    A fixed sleep after `Expand()` is not enough: the popup is created
    asynchronously, so the caller must poll for it rather than assume it exists.
#>
function Get-Submenu {
    param([object]$MenuItem, [string]$Step = 'submenu:popup', [int]$Attempts = 6)

    for ($i = 0; $i -lt $Attempts; $i++) {
        # Wrapped like the seven searches in `Open-ModuleEditor`, because this is
        # the same class of call on the same navigation path: it is reached only
        # from there, and an unwrapped throw here would produce the identical
        # untraceable `ADAPTER_EXCEPTION`.
        $popup = Find-UiaElement -Root $MenuItem -Scope $TS::Children `
            -Condition (New-Condition $AE::ControlTypeProperty ([System.Windows.Automation.ControlType]::Menu)) `
            -Step $Step
        if ($popup) { return $popup }
        Start-Sleep -Milliseconds 450
    }
    return $null
}

<#
    Opens the module editor from the menu bar.

    Returns the `CScriptingInterface` window, or $null. Each step is verified
    before the next begins: a partial navigation produces a misleading "module not
    found" that hides the real cause.
#>
function Open-ModuleEditor {
    param([int]$ProcessId, [string]$Name)

    for ($attempt = 1; $attempt -le 4; $attempt++) {
        $appWindow = Get-PtWindow -ProcessId $ProcessId -ClassName 'CAppWindow'
        if (-not $appWindow) { Start-Sleep -Seconds 1; continue }

        Close-OpenMenus -RootWindow $appWindow
        Start-Sleep -Milliseconds 900

        $menuBar = Find-UiaElement -Root $appWindow -Scope $TS::Descendants `
            -Condition (New-Condition $AE::ControlTypeProperty ([System.Windows.Automation.ControlType]::MenuBar)) `
            -Step 'app-window:menu-bar'
        if (-not $menuBar) { continue }

        $extensions = Find-UiaElement -Root $menuBar -Scope $TS::Children `
            -Condition (New-Condition $AE::NameProperty 'Extensions') `
            -Step 'menu-bar:extensions'
        if (-not $extensions) { continue }
        $extensions.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
        Start-Sleep -Milliseconds 1200

        $extensionsMenu = Get-Submenu -MenuItem $extensions -Step 'extensions-menu:popup'
        if (-not $extensionsMenu) { continue }

        $scripting = Find-UiaElement -Root $extensionsMenu -Scope $TS::Children `
            -Condition (New-Condition $AE::NameProperty 'Scripting') `
            -Step 'extensions-menu:scripting'
        if (-not $scripting) { continue }
        $scripting.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
        Start-Sleep -Milliseconds 1200

        $scriptingMenu = Get-Submenu -MenuItem $scripting -Step 'scripting-menu:popup'
        if (-not $scriptingMenu) { continue }

        $configure = Find-UiaElement -Root $scriptingMenu -Scope $TS::Children `
            -Condition (New-Condition $AE::NameProperty 'Configure PT Script Modules ...') `
            -Step 'scripting-menu:configure'
        if (-not $configure) { continue }
        $configure.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Start-Sleep -Seconds 3

        $configureDialog = Get-PtWindow -ProcessId $ProcessId -ClassName 'CConfigScriptModules'
        if (-not $configureDialog) { continue }

        $tree = Find-UiaElement -Root $configureDialog -Scope $TS::Descendants `
            -Condition (New-Condition $AE::NameProperty 'Apps List') `
            -Step 'configure-dialog:apps-list'
        if (-not $tree) { continue }

        $item = Find-UiaElement -Root $tree -Scope $TS::Descendants `
            -Condition (New-Condition $AE::NameProperty $Name) `
            -Step 'apps-list:module-entry'
        if (-not $item) {
            # The module is not registered. This is the one-time setup step; a
            # clear code lets the orchestrator say so instead of failing vaguely.
            #
            # Note what is *not* concluded here: a COM failure during the search
            # above also lands in this branch, because `Find-UiaElement` returns
            # `$null`. That is deliberate — the search outcome is genuinely unknown
            # in both cases, and inventing a different code for one of them would
            # claim a distinction this code cannot make. `uiaNotes` carries the
            # evidence when a failure was thrown rather than found.
            return @{ window = $null; code = 'MODULE_NOT_REGISTERED' }
        }

        $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
        Start-Sleep -Milliseconds 900

        $editButton = Find-UiaElement -Root $configureDialog -Scope $TS::Descendants `
            -Condition (New-Condition $AE::AutomationIdProperty 'PtApp.BaseCEPListDialog.groupBox_5.m_editBtn') `
            -Step 'configure-dialog:edit-button'
        if (-not $editButton) { continue }
        $editButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Start-Sleep -Seconds 4

        $editor = Get-PtWindow -ProcessId $ProcessId -ClassName 'CScriptingInterface'
        if ($editor) { return @{ window = $editor; code = $null } }
    }

    return @{ window = $null; code = 'EDITOR_NOT_OPENED' }
}

<#
    Reads the Debug Dialog's text through TextPattern.

    The element is a `QTextBrowser`: `Name` only ever returns the placeholder, and
    the actual messages are reachable exclusively through `Text.Pattern`. Reading
    `Name` is what produced the false "the engine produced no output" conclusion
    during the investigation.
#>
function Read-DebugText {
    param([int]$ProcessId)

    $dialog = Get-PtWindow -ProcessId $ProcessId -ClassName 'CDebugDialog' -Attempts 3
    if (-not $dialog) { return '' }

    $output = Find-UiaElement -Root $dialog -Scope $TS::Descendants `
        -Condition (New-Condition $AE::AutomationIdProperty 'PtApp.BaseDebugDialog.m_simpleDebugWidget.m_debugTE') `
        -Step 'debug-dialog:output'
    if (-not $output) { return '' }

    try {
        $pattern = $output.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
        return $pattern.DocumentRange.GetText(-1)
    } catch {
        return ''
    }
}

$result = [ordered]@{
    ok             = $false
    code           = $null
    message        = $null
    moduleState    = $null
    injectedLength = 0
    debug          = ''
    # Added for attempt 4's failure: which UIA step the navigation reached, and
    # any COM failures it survived. Additive — no existing field was renamed, so
    # the adapter's contract is unchanged.
    lastStep       = $null
    uiaNotes       = @()
}

try {
    if (-not (Test-Path -LiteralPath $ScriptSourcePath)) {
        $result.code = 'SCRIPT_SOURCE_MISSING'
        $result.message = 'The generated script file is missing.'
    } else {
        $scriptText = [System.IO.File]::ReadAllText($ScriptSourcePath)

        $process = Get-Process -Name PacketTracer -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowHandle -ne 0 } |
            Select-Object -First 1

        if (-not $process) {
            $result.code = 'PT_NOT_RUNNING'
            $result.message = 'Packet Tracer is not running.'
        } else {
            $editor = Open-ModuleEditor -ProcessId $process.Id -Name $ModuleName

            if (-not $editor.window) {
                $result.code = $editor.code
                $result.message = switch ($editor.code) {
                    'MODULE_NOT_REGISTERED' { 'The TOPOS script module is not registered in Packet Tracer.' }
                    'EDITOR_NOT_OPENED'     { 'The script module editor could not be opened.' }
                    default                 { 'The script module could not be reached.' }
                }
                # The named code says *what* the outcome was; this says where the
                # navigation gave up getting there. Both are needed: the same code
                # is reachable from several different steps.
                if (-not $result.debug) { $result.debug = "step=$($script:UiaStep)" }
            } else {
                $editorWindow = $editor.window
                $result.moduleState = $editorWindow.Current.Name

                # Open Debug first: the module's own output only goes there, and
                # opening it afterwards loses whatever the run already printed.
                $debugButton = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                    -Condition (New-Condition $AE::NameProperty 'Debug') `
                    -Step 'editor:debug-button'
                if ($debugButton) {
                    try { $debugButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { }
                    Start-Sleep -Seconds 3
                }

                $scriptTab = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                    -Condition (New-Condition $AE::NameProperty 'Script Engine') `
                    -Step 'editor:script-engine-tab'
                if ($scriptTab) {
                    try { $scriptTab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() } catch { }
                    Start-Sleep -Milliseconds 1000
                }

                $editorControl = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                    -Condition (New-Condition $AE::AutomationIdProperty 'PtApp.ScriptingInterface.tabs.qt_tabwidget_stackedwidget.ScriptEditor.textEditor') `
                    -Step 'editor:text-control'

                if (-not $editorControl) {
                    $result.code = 'EDITOR_CONTROL_MISSING'
                    $result.message = 'The script editor is not available.'
                } else {
                    # SetValue, not keystrokes: it reaches the Qt document model
                    # and survives Save, and it is immune to the focus and
                    # parenthesis-swallowing problems that make SendKeys unusable
                    # for code.
                    $editorControl.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($scriptText)
                    Start-Sleep -Milliseconds 900
                    $readBack = $editorControl.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
                    $result.injectedLength = $readBack.Length

                    if ($readBack.Length -ne $scriptText.Length) {
                        $result.code = 'INJECTION_MISMATCH'
                        $result.message = 'The generated script did not reach the editor intact.'
                    } else {
                        $infoTab = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                            -Condition (New-Condition $AE::NameProperty 'Info') `
                            -Step 'editor:info-tab'
                        if ($infoTab) {
                            try { $infoTab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() } catch { }
                            Start-Sleep -Milliseconds 800
                        }

                        $saveButton = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                            -Condition (New-Condition $AE::AutomationIdProperty 'PtApp.ScriptingInterface.tabs.qt_tabwidget_stackedwidget.infoTab.scrollArea_2.qt_scrollarea_viewport.scrollAreaWidgetContents_2.groupBox_9.btnSave') `
                            -Step 'editor:save-button'
                        if ($saveButton) {
                            try { $saveButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { }
                            Start-Sleep -Seconds 3
                        }

                        # Stop before start: a running module keeps the old script
                        # in memory and changes to the engine do not take effect
                        # until it is restarted.
                        $debugDialog = Get-PtWindow -ProcessId $process.Id -ClassName 'CDebugDialog' -Attempts 3
                        if ($debugDialog) {
                            $toggle = Find-UiaElement -Root $debugDialog -Scope $TS::Descendants `
                                -Condition (New-Condition $AE::AutomationIdProperty 'PtApp.BaseDebugDialog.m_simpleDebugWidget.m_startStopBtn') `
                                -Step 'debug-dialog:stop-toggle'
                            if ($toggle -and $toggle.Current.Name -eq 'Stop') {
                                $toggle.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                                Start-Sleep -Seconds 3
                            }
                        }

                        $editorWindow = Get-PtWindow -ProcessId $process.Id -ClassName 'CScriptingInterface'
                        $startButton = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                            -Condition (New-Condition $AE::AutomationIdProperty 'PtApp.ScriptingInterface.tabs.qt_tabwidget_stackedwidget.ScriptEditor.btnStart') `
                            -Step 'editor:start-button'
                        if (-not $startButton) {
                            $startButton = Find-UiaElement -Root $editorWindow -Scope $TS::Descendants `
                                -Condition (New-Condition $AE::NameProperty 'Start') `
                                -Step 'editor:start-button-by-name'
                        }

                        if ($startButton) {
                            $startButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                        }

                        # Wait for the artifact rather than for the module: the
                        # saved filename is the contract, and Packet Tracer can
                        # exit mid-run without it ever being written.
                        #
                        # The module writes more than one candidate: it saves, reopens
                        # to verify what it saved, and — when the verified state
                        # changes the encoded name — saves again. Accepting the first
                        # file that appears would race that sequence and could hand
                        # back the pre-verification file, whose name cannot carry the
                        # reopen result. The artifact is the newest name once it has
                        # stopped changing, which also rules out reading a file that
                        # is still being written.
                        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
                        $produced = $null
                        $previous = $null
                        while ((Get-Date) -lt $deadline) {
                            Start-Sleep -Seconds 2
                            $candidate = Get-ChildItem -LiteralPath $OutputDirectory -Filter 'TOPOS-*.pka' -ErrorAction SilentlyContinue |
                                Sort-Object LastWriteTime -Descending |
                                Select-Object -First 1

                            if ($candidate -and $previous -and
                                $candidate.FullName -eq $previous.FullName -and
                                $candidate.LastWriteTime -eq $previous.LastWriteTime) {
                                $produced = $candidate
                                break
                            }
                            $previous = $candidate
                        }

                        $editorWindow = Get-PtWindow -ProcessId $process.Id -ClassName 'CScriptingInterface' -Attempts 2
                        if ($editorWindow) { $result.moduleState = $editorWindow.Current.Name }

                        $result.debug = Read-DebugText -ProcessId $process.Id

                        if ($produced) {
                            $result.ok = $true
                            $result.code = $null
                            $result.message = 'The script module produced an artifact.'
                        } else {
                            $result.code = 'NO_ARTIFACT'
                            $result.message = 'The script module ran but produced no artifact.'
                        }
                    }
                }
            }
        }
    }
} catch {
    $result.code = 'ADAPTER_EXCEPTION'
    $result.message = 'Packet Tracer automation failed unexpectedly.'
    # The step is prepended, not appended: attempt 4's report led with the
    # exception text and left the reader to guess which of seven searches threw.
    $result.debug = "step=$($script:UiaStep) | $($_.Exception.GetType().Name): $($_.Exception.Message)"
}

# The step and the survived COM failures travel on every path, not just the caught
# one: a navigation that exhausted its four attempts fails without an exception,
# and that is precisely when knowing the last step matters most.
$result.lastStep = $script:UiaStep
$result.uiaNotes = @($script:UiaNotes)

# One JSON object, always. The orchestrator must be able to parse a failure as
# easily as a success.
$result | ConvertTo-Json -Depth 4 -Compress