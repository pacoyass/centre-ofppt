# Sends Ctrl+C to another process's console.
#
# On Windows there is no catchable SIGTERM: `process.kill(pid, 'SIGTERM')` resolves to
# TerminateProcess, so a Node handler for it never runs. The graceful path a human
# actually produces is Ctrl+C, which arrives as CTRL_C_EVENT and becomes SIGINT. This
# reproduces that.
#
# FreeConsole first, because AttachConsole fails for a process that already owns a
# console. That is also why results go to a file: after FreeConsole this process has
# no stdout to write them to.
#
# ASCII only, deliberately: this file is executed by Windows PowerShell and a stray
# non-ASCII character would be mangled by whatever encoding the caller used.

param(
    [Parameter(Mandatory = $true)][int]$TargetPid,
    [ValidateSet('CTRL_C', 'CTRL_BREAK', 'CTRL_CLOSE')][string]$Event = 'CTRL_C',
    [switch]$Probe,
    [string]$OutFile = "$env:TEMP\topos-ctrlc.txt"
)

$eventId = switch ($Event) {
    'CTRL_C' { 0 }
    'CTRL_BREAK' { 1 }
    'CTRL_CLOSE' { 2 }
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ToposConsole
{
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool FreeConsole();

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool AttachConsole(uint processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GenerateConsoleCtrlEvent(uint ctrlEvent, uint processGroupId);
}
'@

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("target=$TargetPid")
$lines.Add("attachMode=$($Probe.IsPresent)")

[ToposConsole]::FreeConsole() | Out-Null
$attached = [ToposConsole]::AttachConsole([uint32]$TargetPid)
$attachError = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
$lines.Add("attached=$attached attachError=$attachError")

if ($attached -and -not $Probe) {
    # Written before the event, so the record survives even if this process is the
    # next thing Ctrl+C reaches - which it will be, since it just joined the console.
    $lines.Add("aboutToSend=$Event")
    [System.IO.File]::WriteAllLines($OutFile, $lines)

    $sent = [ToposConsole]::GenerateConsoleCtrlEvent([uint32]$eventId, 0)
    $sendError = [Runtime.InteropServices.Marshal]::GetLastWin32Error()

    $lines.Add("sent=$sent sendError=$sendError")
    [System.IO.File]::WriteAllLines($OutFile, $lines)
    # If the event reached this process first, nothing below runs. That is expected.
    Start-Sleep -Milliseconds 500
} else {
    [System.IO.File]::WriteAllLines($OutFile, $lines)
}

if ($attached) { [ToposConsole]::FreeConsole() | Out-Null }
exit 0