/**
 * Generates the JavaScript the Packet Tracer Script Module executes.
 *
 * ## Why a generated script rather than a fixed one
 *
 * The topology, the instructions and the timer come from the teacher's exam. The
 * module receives them as literals because the script engine has no way to call
 * back into TOPOS: there is no socket API, and `customUdp` is simulator traffic,
 * not an OS socket. Everything the script needs is therefore baked in.
 *
 * ## Why the result travels in a filename
 *
 * `SystemFileManager` can read, copy, move, encrypt and decrypt — it has **no
 * write**. `dprint` output only exists in a Debug Dialog, and Packet Tracer
 * exited unannounced three times during the investigation, taking that dialog
 * with it. The measurements are therefore encoded into the **saved artifact's own
 * filename**, which is written to disk by Packet Tracer itself and survives any
 * crash. This is the channel that was actually validated (§25.5): the observed
 * counts were read back from `OUT3_b8-45_a9-46.pka` after a full restart.
 *
 * The encoding is integer-only so it is unambiguous to parse: percentages are
 * carried as hundredths, booleans as bits of one `flags` integer.
 *
 * ## Why the script never throws
 *
 * Packet Tracer treats an uncaught script error as a module fault; a throw in
 * `main()` can take the whole session down with the artifact half-written. Every
 * step is wrapped, and a failure is recorded in `flags` rather than propagated —
 * the adapter must be able to report *what* failed, not merely that the module
 * died.
 *
 * ## API names that matter
 *
 * `getChildNodeAt`, not `getChildAt` — the latter does not exist and throws
 * `TypeError`. Device and cable types are passed as the verified integers;
 * `ComparatorClass` is `undefined` in the script scope, so no enum object may be
 * referenced.
 */

/** Bit meanings inside the encoded `flags` integer. */
export const RESULT_FLAGS = Object.freeze({
  instructionsApplied: 1 << 0,
  timerApplied: 1 << 1,
  removalsApplied: 1 << 2,
  reopenSucceeded: 1 << 3,
  answerNetworkPresent: 1 << 4,
  initialNetworkPresent: 1 << 5,
});

/** Prefix that makes a produced file identifiable in a directory listing. */
export const RESULT_PREFIX = 'TOPOS';

/**
 * Turns a percentage into an integer that survives a filename.
 *
 * `12.5` becomes `1250`. A float in a filename would collide with the extension
 * separator and would format differently across locales, so the value is carried
 * in hundredths.
 *
 * @param {number} value
 * @returns {number}
 */
const percentageToHundredths = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return -1;
  return Math.round(value * 100);
};

/**
 * Builds the filename the script will save into.
 *
 * Exported so the adapter can parse it with the same field order it was written
 * with — one definition, two readers, no drift.
 *
 * @param {{
 *   assessmentItemCount:number, assessmentScoreCount:number, leafCount:number,
 *   treeChildCount:number, percentageComplete:number, isActivityFile:boolean,
 *   flags:number, countDownMs:number, devicesAdded:number, linksAdded:number,
 * }} measurements
 * @returns {string} filename without directory, ending in `.pka`
 */
export function encodeResultFilename(measurements) {
  const part = (value) =>
    Number.isInteger(value) && value >= 0 ? String(value) : 'x';

  // The percentage goes through `percentageToHundredths` first, so 12.5 becomes
  // the integer 1250. `part()` then answers `'x'` for anything that is not a
  // whole, non-negative number — a raw float here would collide with the `-`
  // separator and format differently across locales.
  return `${[
    RESULT_PREFIX,
    part(measurements.assessmentItemCount),
    part(measurements.assessmentScoreCount),
    part(measurements.leafCount),
    part(measurements.treeChildCount),
    part(percentageToHundredths(measurements.percentageComplete)),
    measurements.isActivityFile === true ? '1' : '0',
    part(measurements.flags),
    part(measurements.countDownMs),
    part(measurements.devicesAdded),
    part(measurements.linksAdded),
  ].join('-')}.pka`;
}

/**
 * Parses a filename produced by {@link encodeResultFilename}.
 *
 * Returns `null` for anything that is not one of ours, so a directory listing can
 * be filtered without string surgery at the call site. A field that is not a
 * non-negative integer parses as `null`, which the verdict then treats as a
 * missing measurement rather than as zero.
 *
 * @param {string} filename
 * @returns {object|null}
 */
export function decodeResultFilename(filename) {
  if (typeof filename !== 'string') return null;
  if (!filename.startsWith(`${RESULT_PREFIX}-`)) return null;
  if (!filename.toLowerCase().endsWith('.pka')) return null;

  const fields = filename.slice(0, -4).split('-');
  if (fields.length !== 11) return null;

  const numbers = fields.slice(1).map((raw) => {
    if (raw === 'x') return null;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0 ? value : null;
  });

  const [
    assessmentItemCount,
    assessmentScoreCount,
    leafCount,
    treeChildCount,
    percentageHundredths,
    isActivityFileRaw,
    flags,
    countDownMs,
    devicesAdded,
    linksAdded,
  ] = numbers;

  return {
    assessmentItemCount,
    assessmentScoreCount,
    leafCount,
    treeChildCount,
    percentageComplete:
      percentageHundredths === null ? null : percentageHundredths / 100,
    isActivityFile: isActivityFileRaw === 1,
    flags,
    countDownMs,
    devicesAdded,
    linksAdded,
  };
}

/**
 * Escapes a value for embedding as a JavaScript string literal.
 *
 * The specification reaches this function already validated, but it is still
 * teacher-authored text and it is being written into code that runs with Packet
 * Tracer's privileges. `JSON.stringify` produces a safe double-quoted literal;
 * the extra replacements neutralise the two characters that can break out of a
 * script block in an HTML-ish host (`<` and `>`), belt and braces.
 *
 * @param {string} value
 * @returns {string} a quoted literal, quotes included
 */
const literal = (value) =>
  JSON.stringify(String(value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');

/**
 * Builds the complete script the module will run.
 *
 * @param {{
 *   templatePath:string,
 *   outputDirectory:string,
 *   spec:{topology:{devices:Array,links:Array,removeDevices:Array},instructions:{html:string},timer:{countDownMs:number}},
 * }} input
 * @returns {{script:string, expectedFilenameShape:string}}
 */
export function buildRuntimeScript({ templatePath, outputDirectory, spec }) {
  if (typeof templatePath !== 'string' || templatePath.trim() === '') {
    throw new Error('templatePath is required');
  }
  if (typeof outputDirectory !== 'string' || outputDirectory.trim() === '') {
    throw new Error('outputDirectory is required');
  }
  if (!spec || typeof spec !== 'object') throw new Error('spec is required');

  const devices = JSON.stringify(
    spec.topology.devices.map((device) => ({
      t: device.typeValue,
      m: device.model,
      x: device.x,
      y: device.y,
      l: device.label ?? '',
    })),
  );
  const links = JSON.stringify(
    spec.topology.links.map((link) => ({
      fd: link.fromDevice,
      fp: link.fromPort,
      td: link.toDevice,
      tp: link.toPort,
      c: link.connectValue,
    })),
  );
  const removals = JSON.stringify(spec.topology.removeDevices);
  const instructions = literal(spec.instructions.html ?? '');
  const countDownMs = Number.isInteger(spec.timer.countDownMs)
    ? spec.timer.countDownMs
    : 0;

  const flag = (name) => `FLAGS | ${RESULT_FLAGS[name]}`;

  // The script is assembled as a template because it is generated code, not
  // application logic. Everything variable goes through `JSON.stringify` above.
  const script = `var TEMPLATE = ${literal(templatePath)};
var OUTDIR = ${literal(outputDirectory)};
var DEVICES = ${devices};
var LINKS = ${links};
var REMOVALS = ${removals};
var INSTRUCTIONS = ${instructions};
var COUNTDOWN = ${countDownMs};
var PREFIX = ${literal(RESULT_PREFIX)};

var FLAGS = 0;
var DEVICES_ADDED = 0;
var LINKS_ADDED = 0;

function safe(fn, bit) {
  try {
    fn();
    if (bit) FLAGS = FLAGS | bit;
    return true;
  } catch (e) {
    return false;
  }
}

function read(fn, fallback) {
  try {
    var value = fn();
    return value === undefined || value === null ? fallback : value;
  } catch (e) {
    return fallback;
  }
}

// Percentages are compared at the precision the build name encodes, so a
// floating-point representation difference between two reads of the same file
// cannot be mistaken for a failed reopen.
function roundPct(pct) {
  return pct === null || pct === undefined ? null : Math.round(pct * 100);
}

function buildName(items, scores, leaves, children, pct, isAct, cd) {
  var parts = [
    PREFIX,
    items === null ? 'x' : String(items),
    scores === null ? 'x' : String(scores),
    leaves === null ? 'x' : String(leaves),
    children === null ? 'x' : String(children),
    pct === null ? 'x' : String(Math.round(pct * 100)),
    isAct ? '1' : '0',
    String(FLAGS),
    cd === null ? 'x' : String(cd),
    String(DEVICES_ADDED),
    String(LINKS_ADDED)
  ];
  return parts.join('-') + '.pka';
}

function main() {
  var aw = null;
  var file = null;
  var items = null;
  var scores = null;
  var leaves = null;
  var children = null;
  var pct = null;
  var cd = null;
  var isAct = false;

  try {
    aw = ipc.appWindow();
  } catch (e) {
    dprint('TOPOS appWindow failed: ' + e);
  }

  if (aw) {
    // 1. Open the approved template. This is the only documented way to obtain
    //    an ActivityFile: a fresh file is a NetworkFile and cannot be promoted.
    try {
      aw.fileOpen(TEMPLATE);
    } catch (e) {
      dprint('TOPOS open failed: ' + e);
    }

    // 2. Remove devices the teacher excluded.
    safe(function () {
      var lw = aw.getActiveWorkspace().getLogicalWorkspace();
      for (var i = 0; i < REMOVALS.length; i++) {
        lw.removeDevice(REMOVALS[i]);
      }
    }, ${flag('removalsApplied')});

    // 3. Place devices and connect them.
    safe(function () {
      var lw = aw.getActiveWorkspace().getLogicalWorkspace();
      var labels = {};
      for (var i = 0; i < DEVICES.length; i++) {
        var d = DEVICES[i];
        // addDevice answers the name Packet Tracer chose - "PC0", "Switch2", and
        // so on. It is not predictable from the specification, because it
        // depends on what the template already contains, so a link may only name
        // a device through the label the teacher gave it here.
        var assigned = lw.addDevice(d.t, d.m, d.x, d.y);
        if (d.l !== '') { labels[d.l] = assigned; }
        DEVICES_ADDED = DEVICES_ADDED + 1;
      }
      for (var j = 0; j < LINKS.length; j++) {
        var k = LINKS[j];
        try {
          lw.createLink(
            labels[k.fd] || k.fd,
            k.fp,
            labels[k.td] || k.td,
            k.tp,
            k.c
          );
          LINKS_ADDED = LINKS_ADDED + 1;
        } catch (e) {
          dprint('TOPOS link failed: ' + e);
        }
      }
    });

    // 4. Instructions and timer on the activity itself.
    safe(function () {
      if (INSTRUCTIONS !== '') {
        file = aw.getActiveFile();
        file.insertInstructionPage(INSTRUCTIONS, 0);
      }
    }, ${flag('instructionsApplied')});

    safe(function () {
      if (COUNTDOWN > 0) {
        file = file || aw.getActiveFile();
        file.setCountDownTime(COUNTDOWN);
      }
    }, ${flag('timerApplied')});

    // 5. Measure before saving. A template whose counts already differ from its
    //    recorded baseline means the template itself changed, which the verdict
    //    must see.
    try {
      file = file || aw.getActiveFile();
      items = read(function () { return file.getAssessmentItemsCount(); }, null);
      scores = read(function () { return file.getAssessmentScoreCount(); }, null);
      pct = read(function () { return file.getPercentageComplete(); }, null);
      cd = read(function () { return file.getCountDownTime(); }, null);
      var tree = read(function () { return file.getComparatorTree(); }, null);
      leaves = tree ? read(function () { return tree.getLeafCount(); }, null) : null;
      children = tree ? read(function () { return tree.getChildCount(); }, null) : null;
      isAct = read(function () { return file.isActivityFile(); }, false) === true;
      if (read(function () { return file.getAnsNetworkFile(); }, null)) {
        FLAGS = FLAGS | ${RESULT_FLAGS.answerNetworkPresent};
      }
      if (read(function () { return file.getInitNetworkFile(); }, null)) {
        FLAGS = FLAGS | ${RESULT_FLAGS.initialNetworkPresent};
      }
    } catch (e) {
      dprint('TOPOS measure failed: ' + e);
    }

    // 6. Save once, so there is a file to verify. The name carries the
    //    measurements, so the result reaches the adapter even if Packet Tracer
    //    exits immediately afterwards.
    try {
      aw.fileSaveAs(OUTDIR + '/' + buildName(items, scores, leaves, children, pct, isAct, cd));
    } catch (e) {
      dprint('TOPOS save failed: ' + e);
    }

    // 7. Reopen what was just written and prove it is real by re-measuring it.
    //    A save that "succeeded" while the content was discarded is the failure
    //    this step exists to catch, and it was observed four times during the
    //    investigation.
    //
    //    isActivityFile() on its own is not evidence that the activity survived:
    //    it says the file parsed, not that it holds what was saved. The reopened
    //    file must report the same item count and percentage measured before the
    //    save. Percentages are compared at the precision the name encodes, so a
    //    floating-point representation difference cannot decide this.
    var verified = false;
    safe(function () {
      var probe = buildName(items, scores, leaves, children, pct, isAct, cd);
      aw.fileOpen(OUTDIR + '/' + probe);
      var again = aw.getActiveFile();
      if (again && again.isActivityFile()) {
        var itemsAgain = read(function () { return again.getAssessmentItemsCount(); }, null);
        var pctAgain = read(function () { return again.getPercentageComplete(); }, null);
        if (
          itemsAgain === items &&
          roundPct(pctAgain) === roundPct(pct)
        ) {
          verified = true;
          FLAGS = FLAGS | ${RESULT_FLAGS.reopenSucceeded};
        }
      }
    });

    // 8. The build name is the only channel that carries the flags, and step 6 had
    //    to write it before the reopen was known. So the file that will be reported
    //    is written *now*, under the name that carries the verified state.
    //
    //    That write is itself a save, and the name is a claim about *it* — so it is
    //    reopened and re-measured too. If it does not read back, the claim is
    //    withdrawn and the corrected name is written. A reported artifact can
    //    therefore carry the reopen bit only when it is the file that was
    //    reopened, and a discarded second write can never be reported as verified.
    var finalOk = false;
    if (verified) {
      var finalName = buildName(items, scores, leaves, children, pct, isAct, cd);
      safe(function () { aw.fileSaveAs(OUTDIR + '/' + finalName); });

      safe(function () {
        aw.fileOpen(OUTDIR + '/' + finalName);
        var back = aw.getActiveFile();
        if (back && back.isActivityFile()) {
          finalOk =
            read(function () { return back.getAssessmentItemsCount(); }, null) === items &&
            roundPct(read(function () { return back.getPercentageComplete(); }, null)) === roundPct(pct);
        }
      });

      if (!finalOk) {
        FLAGS = FLAGS & ~${RESULT_FLAGS.reopenSucceeded};
        safe(function () {
          aw.fileSaveAs(OUTDIR + '/' + buildName(items, scores, leaves, children, pct, isAct, cd));
        });
      }
    }
  }

  dprint('TOPOS done flags=' + FLAGS);
}

function cleanUp() {}
`;

  return {
    script,
    expectedFilenameShape: `${RESULT_PREFIX}-<items>-<scores>-<leaves>-<children>-<pctHundredths>-<isActivity>-<flags>-<countDown>-<devices>-<links>.pka`,
  };
}
