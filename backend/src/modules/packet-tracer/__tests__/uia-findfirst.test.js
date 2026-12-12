import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(HERE, '../../../../adapter/pt-automation.ps1');
const HARNESS = path.join(HERE, 'fixtures', 'pt-uia-harness.ps1');

/**
 * The UIA `FindFirst` helper, exercised against the real script.
 *
 * ## What went wrong
 *
 * Attempt 4 reached the PowerShell driver for the first time and failed with the
 * generic `ADAPTER_EXCEPTION`. A UIA `FindFirst` had thrown a terminating
 * `MethodInvocationException` — HRESULT `E_FAIL` from a COM component — and every
 * call site in `Open-ModuleEditor` guards with `if (-not $x) { continue }`. That
 * guard handles a **null return**, not a **throw**, so the exception skipped it and
 * unwound to the outer catch, which reports one generic code for every search and
 * therefore said nothing about which of the seven had failed.
 *
 * ## How these tests avoid touching Packet Tracer
 *
 * The harness extracts the functions from the shipped file with PowerShell's own
 * AST parser and dot-sources them individually, so this is the real code and not a
 * copy. It then drives the helper with a compiled .NET type whose `FindFirst`
 * throws a real `COMException` — a PowerShell function or `ScriptMethod` would not
 * reproduce the failure mode. The one check that runs the whole script passes a
 * `-ScriptSourcePath` that does not exist, so it stops at `SCRIPT_SOURCE_MISSING`
 * before the branch that reads the Packet Tracer process list.
 *
 * `powershell.exe` is required; on a host without it the suite reports the skip
 * rather than pretending the behaviour was verified.
 */
const runHarness = async () => {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      HARNESS,
      '-ScriptPath',
      SCRIPT,
    ],
    { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );

  return JSON.parse(stdout.trim().split(/\r?\n/).pop());
};

const isWindows = process.platform === 'win32';
let result;

if (isWindows) {
  result = await runHarness().catch((error) => ({
    harnessFailed: `${error.message} :: ${String(error.stderr ?? '').slice(0, 500)}`,
  }));
} else {
  /*
   * Unreachable while `vitest.config.js` lists this file in `WINDOWS_ONLY_SUITES` — it is never
   * collected off Windows.
   *
   * It throws rather than returning a stub because a stub made the assertions below pass
   * vacuously: `expect(result.harnessFailed).toBeUndefined()` is true for an object that never
   * ran anything, so a mistaken off-Windows load would have failed late, at
   * `result.functionsFound`, for a reason unrelated to the real problem.
   */
  throw new Error(
    'uia-findfirst.test.js needs powershell.exe and must not be collected off Windows; ' +
      'vitest.config.js excludes it through WINDOWS_ONLY_SUITES.',
  );
}

/*
 * This whole file is Windows-only, and `vitest.config.js` excludes it — by **platform**, not by
 * an environment variable — when the host is not Windows.
 *
 * Excluding the file is the only guard that works. Measured on the installed vitest 4.1.11, not assumed:
 *
 * - `describe.skipIf(!isWindows)` collects the suite and reports it **skipped**. These ten, plus
 *   one in `adapter-dispatch.test.js`, are what failed the `backend-redis` zero-skip gate on
 *   2026-12-10 with `2865 passed | 11 skipped` — a red job whose tests had all passed, blaming a
 *   Redis service that was healthy.
 * - `describe.runIf(isWindows)` is the same mechanism: Vitest implements `runIf` as
 *   `skipIf(!condition)`. A probe holding `describe.runIf(false)(…)` reported
 *   `numPendingTests = 4`, every assertion at `status: "skipped"`.
 * - Registering nothing off Windows also fails, differently: the file then collects **zero**
 *   tests, which Vitest reports as `failed` with exit 1.
 *
 * So the file leaves the collection instead, and that lives in the config where a reader of the
 * test runner will find it. `src/__tests__/platform-gated-tests.test.js` keeps the list honest.
 *
 * If this file is ever loaded off Windows anyway — the exclusion removed by mistake — the tests
 * below fail loudly rather than reporting a skip, which is the failure worth having.
 */
describe('UIA FindFirst resilience', () => {
  it('ran the harness against the shipped script', () => {
    expect(result.harnessFailed).toBeUndefined();
    expect(result.parseErrors).toBeUndefined();
    expect(result.functionsFound).toContain('Find-UiaElement');
    // The harness loads the exact functions it needs; omitting one once made a
    // check pass for the wrong reason, so it is asserted.
    expect(result.functionsLoaded).toEqual([]);
    expect(result.uiaTypesLoaded).toBe(true);
  });

  it('returns the original element on a successful search', () => {
    expect(result.successReturnsOriginal).toBe(true);
    expect(result.successStepRecorded).toBe(true);
  });

  it('returns null when FindFirst throws, so the caller keeps its own logic', () => {
    expect(result.comFailureReturnsNull).toBe(true);
    expect(result.nullRootReturnsNull).toBe(true);
    // A null root is an ordinary state after a failed window search, not a
    // failure to report.
    expect(result.nullRootRecordsNoNote).toBe(true);
  });

  it('records the step and the exception type, bounded', () => {
    expect(result.noteRecorded).toBe(true);
    expect(result.noteMentionsStep).toBe(true);
    expect(result.noteMentionsComType).toBe(true);
    expect(result.noteIsBoundedAndShort).toBe(true);
    expect(result.lastStepIsTheFailedOne).toBe(true);
  });

  it('does not swallow exceptions from outside the FindFirst call', () => {
    // The try block contains exactly one statement, so the handler is scoped to
    // that call by construction. Both directions are asserted: a different method
    // on the same object still throws, and so does code the helper merely precedes.
    expect(result.unrelatedMethodStillThrows).toBe(true);
    expect(result.codeAroundHelperStillThrows).toBe(true);
  });

  it('lets a rejected search follow the existing retry loop', () => {
    expect(result.retrySurvivesComFailure).toBe(true);
    // Empty means the loop ended without an exception escaping it.
    expect(result.retryError).toBeNull();
    expect(result.retryRecordedStep).toBe(true);
    expect(result.retryRecordedNotes).toBe(true);
    expect(result.retryNoteMentionsCom).toBe(true);
  });

  it('routes all seven searches in Open-ModuleEditor through the helper', () => {
    expect(result.openModuleEditorDirectFindFirstCount).toBe(0);
    expect(result.openModuleEditorHelperCallCount).toBe(7);
    expect(result.openModuleEditorSteps).toEqual([
      'app-window:menu-bar',
      'menu-bar:extensions',
      'extensions-menu:scripting',
      'scripting-menu:configure',
      'configure-dialog:apps-list',
      'apps-list:module-entry',
      'configure-dialog:edit-button',
    ]);
  });

  it('adds the step fields without changing the JSON contract', () => {
    expect(result.jsonParses).toBe(true);
    // The earliest exit, chosen so the live process list is never read.
    expect(result.jsonCode).toBe('SCRIPT_SOURCE_MISSING');
    expect(result.jsonHasLastStepField).toBe(true);
    expect(result.jsonHasUiaNotesField).toBe(true);
    // Every original field is still there: additive, nothing renamed.
    expect(result.jsonKeepsOriginalFields).toBe(true);
    expect(result.rawOutputIsOneLine).toBe(true);
  });

  it('reports the step when the outer catch fires', () => {
    // Asserted statically, not dynamically: the only path that reaches the outer
    // catch runs through a live Packet Tracer, which this suite must never drive.
    // The check still bites — dropping the step from the debug string is what it
    // is looking for.
    expect(result.adapterCatchFound).toBe(true);
    expect(result.outerCatchIncludesStep).toBe(true);
    expect(result.outerCatchKeepsExceptionType).toBe(true);
    expect(result.declaresBothFields).toBe(true);
  });

  it('emits the step fields on every path, not only the caught one', () => {
    // A navigation that exhausts its four attempts fails *without* an exception,
    // which is exactly when the last step matters most.
    expect(result.assignsLastStep).toBe(true);
    expect(result.assignsUiaNotes).toBe(true);
  });
});
