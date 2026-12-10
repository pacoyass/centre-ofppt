# Job-object supervisor for the Packet Tracer adapter.
#
# ## STATUS: wired, behind `PACKET_TRACER_SUPERVISE_ADAPTER=1`
#
# `adapter-dispatch.js` spawns this script instead of node directly when that
# variable is set, and an integration test runs a real child through it to prove the
# adapter's exit code and stderr still cross the extra boundary.
#
# It is **off by default**, and the reason is measured rather than cautious: on this
# host an **attached** child (`detached: false`, which is what the backend spawns) is
# already gone within seconds of its parent exiting, while a **detached** one survives
# as an orphan (`backend/.iso-test.mjs` shows both in about six seconds). The process
# tree is torn down by whatever launches the backend, so here the supervisor adds a
# process and a failure mode without adding a guarantee.
#
# That is an observation about this machine, not a platform property. A deployment
# that launches the backend some other way — a service manager that does not use a
# job object — could orphan the adapter, and this script is what closes that. Turn it
# on there, and reproduce the orphan case first: if a plain attached child already
# dies with its parent, leave it off.
#
# ## The guarantee this exists for
#
# Node's `spawn(..., { detached: false })` gives no parent-death guarantee on
# Windows: the child is reparented when its parent exits, and it keeps running. So a
# backend (or a dev-server restart) that dies mid-build leaves an adapter controlling
# Packet Tracer with nothing left to notice it.
#
# ## How the guarantee is made
#
# 1. Create a job object and set `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. The OS
#    terminates every process in the job when its last handle closes.
# 2. Assign **this supervisor** to that job.
# 3. Start the adapter. Windows puts a child of a process inside a job into the same
#    job automatically, so the adapter joins without a second assignment race.
# 4. Exit when the adapter exits, or when the process that launched us disappears.
#    Either way the job's handles close and the OS kills whatever is still in it.
#
# The consequence: killing the backend kills the supervisor (it notices the parent is
# gone), which kills the adapter. No `taskkill`, no process-name matching, and
# nothing outside the job can be affected — the job contains exactly this process
# and its descendants.
#
# ## Why it is a separate script and not in the driver
#
# `pt-automation.ps1` drives the Packet Tracer UI and must not also be responsible for
# process lifetime: it is replaced on every run and it exits before the adapter does
# in some paths. This runs for exactly as long as the adapter does.

param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [Parameter(Mandatory = $true)][string]$Arguments,
    [int]$ParentPid = 0,
    [int]$PollMilliseconds = 1000
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ToposJob
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetInformationJobObject(
        IntPtr job, int infoClass, IntPtr info, uint infoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll")]
    public static extern IntPtr GetCurrentProcess();

    [StructLayout(LayoutKind.Sequential)]
    public struct BasicLimit
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct IoCounters
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct ExtendedLimit
    {
        public BasicLimit BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    public const int ExtendedLimitInformationClass = 9;
    public const uint KillOnJobClose = 0x2000;

    public static bool ArmKillOnClose(IntPtr job)
    {
        var info = new ExtendedLimit();
        info.BasicLimitInformation.LimitFlags = KillOnJobClose;

        int length = Marshal.SizeOf(typeof(ExtendedLimit));
        IntPtr buffer = Marshal.AllocHGlobal(length);
        try
        {
            Marshal.StructureToPtr(info, buffer, false);
            return SetInformationJobObject(job, ExtendedLimitInformationClass, buffer, (uint)length);
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }
}
'@

# The handle is deliberately never closed: while this process lives, the job lives,
# and the moment it exits the OS closes the handle and kills the contents.
$job = [ToposJob]::CreateJobObject([IntPtr]::Zero, $null)
if ($job -eq [IntPtr]::Zero) {
    [Console]::Error.WriteLine('supervisor: CreateJobObject failed')
    exit 20
}

if (-not [ToposJob]::ArmKillOnClose($job)) {
    [Console]::Error.WriteLine('supervisor: could not set kill-on-job-close')
    exit 21
}

if (-not [ToposJob]::AssignProcessToJobObject($job, [ToposJob]::GetCurrentProcess())) {
    # Assigned-jobs already in a non-breakaway job (some CI sandboxes) cannot be
    # nested. Refusing is the honest outcome: a supervisor that cannot arm the job
    # would give a guarantee it does not have.
    [Console]::Error.WriteLine('supervisor: this process cannot join a job object')
    exit 22
}

$childArgs = @($Arguments)

# `.NET Process` rather than `Start-Process -PassThru`: the latter's `ExitCode` is
# frequently unreadable ("No process is associated with this object"), and a
# supervisor that cannot report the adapter's outcome must not invent one. With
# `UseShellExecute = $false` and no redirection the child inherits this process's
# stdout/stderr, so the adapter's own diagnostics still reach the caller's pipe.
$startInfo = New-Object System.Diagnostics.ProcessStartInfo
$startInfo.FileName = $Executable
$startInfo.Arguments = $Arguments
$startInfo.UseShellExecute = $false
$startInfo.RedirectStandardOutput = $false
$startInfo.RedirectStandardError = $false

try {
    $child = [System.Diagnostics.Process]::Start($startInfo)
} catch {
    [Console]::Error.WriteLine("supervisor: could not start the adapter: $($_.Exception.Message)")
    exit 23
}

if (-not $child) {
    [Console]::Error.WriteLine('supervisor: could not start the adapter')
    exit 23
}

# Report the adapter's pid on the first line so the caller can record it without
# parsing anything else. The adapter's own output follows on the same streams.
[Console]::Out.WriteLine("supervised-pid=$($child.Id)")
[Console]::Out.Flush()

while ($true) {
    if ($child.WaitForExit($PollMilliseconds)) {
        try {
            exit $child.ExitCode
        } catch {
            [Console]::Error.WriteLine('supervisor: the adapter exited but its code is unreadable')
            exit 25
        }
    }

    if ($ParentPid -gt 0) {
        $parent = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
        if (-not $parent) {
            # The process that launched us is gone. Exiting closes the job handle and
            # the OS terminates the adapter; that is the whole point of this script.
            exit 24
        }
    }
}