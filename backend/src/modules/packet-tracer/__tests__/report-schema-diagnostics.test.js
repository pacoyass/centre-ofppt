import { describe, expect, it } from 'vitest';

import { reportTestResultSchema } from '../schemas/packet-tracer.schemas.js';

/**
 * The report body must carry the UIA diagnostics through validation.
 *
 * `lastStep` and `uiaNotes` are the only evidence that separates "the element was
 * absent" from "the search for it threw a COM error". If validation silently
 * dropped them the distinction would be lost at the last possible moment — after
 * the adapter had already gone to the trouble of collecting it.
 *
 * The `report` field is deliberately an open record: its shape is owned by the
 * adapter's report contract, not by this schema, so a newer adapter can add a
 * field without a coordinated release. These tests pin that openness for the two
 * fields that depend on it.
 */
const valid = () => ({
  params: { runId: '11111111-2222-4333-8444-555555555555' },
  body: {
    report: {
      schemaVersion: 1,
      diagnostics: {
        debug: 'TOPOS done flags=63',
        lastStep: 'configure-dialog:apps-list',
        uiaNotes: ['apps-list:module-entry :: COMException: HRESULT E_FAIL'],
      },
    },
    artifactBase64: null,
    generatorVersion: '1.0.0',
  },
});

describe('reportTestResultSchema — UIA diagnostics survive validation', () => {
  it('accepts a report carrying lastStep and uiaNotes', () => {
    expect(reportTestResultSchema.safeParse(valid()).success).toBe(true);
  });

  it('does not strip them from the parsed result', () => {
    const parsed = reportTestResultSchema.parse(valid());

    expect(parsed.body.report.diagnostics.lastStep).toBe(
      'configure-dialog:apps-list',
    );
    expect(parsed.body.report.diagnostics.uiaNotes).toEqual([
      'apps-list:module-entry :: COMException: HRESULT E_FAIL',
    ]);
    // The existing diagnostic is preserved alongside them.
    expect(parsed.body.report.diagnostics.debug).toBe('TOPOS done flags=63');
  });

  it('still accepts a report from an adapter that emits neither field', () => {
    const input = valid();
    delete input.body.report.diagnostics.lastStep;
    delete input.body.report.diagnostics.uiaNotes;

    expect(reportTestResultSchema.safeParse(input).success).toBe(true);
  });
});

describe('reportTestResultSchema — the report fence', () => {
  /**
   * The route validates before the service sees anything, so a field the schema does
   * not know is dropped with a 400 and the run never receives a verdict.
   *
   * That is exactly what happened when the fence was added: the service, the worker
   * and the adapter all carried `adapterId`, every unit test passed because they call
   * the service directly, and a live run failed with `ADAPTER_NO_REPORT` — the report
   * was rejected at the door with `Unrecognized key: "adapterId"`. These tests are
   * the ones that would have caught it.
   */

  it('accepts the fence the adapter was dispatched under', () => {
    const input = valid();
    input.body.adapterId = '4c1a6ad2-0000-4000-8000-000000000000';

    expect(reportTestResultSchema.safeParse(input).success).toBe(true);
  });

  it('does not strip it from the parsed result', () => {
    const input = valid();
    input.body.adapterId = '4c1a6ad2-0000-4000-8000-000000000000';

    expect(reportTestResultSchema.parse(input).body.adapterId).toBe(
      '4c1a6ad2-0000-4000-8000-000000000000',
    );
  });

  it('accepts a report without one, for an adapter started before the field existed', () => {
    expect(reportTestResultSchema.safeParse(valid()).success).toBe(true);
  });

  it('still refuses a field it does not know, so the fence did not loosen the body', () => {
    // The point of adding `adapterId` above is that it is now *known*. If strictness
    // had been dropped instead, this would pass — and an arbitrary body would reach
    // the service.
    const input = valid();
    input.body.somethingElse = 'unexpected';

    expect(reportTestResultSchema.safeParse(input).success).toBe(false);
  });
});
