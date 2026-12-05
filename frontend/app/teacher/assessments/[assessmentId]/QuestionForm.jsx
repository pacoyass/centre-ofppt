"use client";

import { useActionState, useState } from "react";
import { createQuestion, updateQuestion } from "@/actions/questions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TYPE_OPTIONS = [
  { value: "SINGLE_CHOICE", label: "Single choice", kind: "choice" },
  { value: "MULTIPLE_CHOICE", label: "Multiple choice", kind: "choice" },
  { value: "TRUE_FALSE", label: "True / false", kind: "boolean" },
  { value: "SHORT_TEXT", label: "Short text", kind: "written" },
  { value: "POWERSHELL", label: "PowerShell command", kind: "command" },
  { value: "LINUX_SHELL", label: "Linux shell command", kind: "command" },
  { value: "CISCO_CLI", label: "Cisco CLI command", kind: "command" },
];

const SLOTS = [0, 1, 2, 3];
const TEXTAREA_CLASS =
  "w-full rounded-topos-2 border border-input bg-transparent px-2.5 py-2 text-sm";

function parseLines(value) {
  return String(value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function initialGroups(question, points) {
  const groups = question?.gradingConfig?.groups;
  if (Array.isArray(groups) && groups.length > 0) {
    return groups.map((group) => ({
      id: String(group.id),
      points: String(group.points),
      anyOf: Array.isArray(group.anyOf) ? group.anyOf : [],
    }));
  }
  return [{ id: "g1", points: String(question?.points ?? points), anyOf: [] }];
}

function initialForbidden(question) {
  const rules = question?.gradingConfig?.forbidden;
  if (!Array.isArray(rules)) return [];

  return rules.map((rule) => ({
    id: String(rule.id),
    points: String(rule.penalty),
    field: Array.isArray(rule.sequences) ? "sequences" : "patterns",
    values: Array.isArray(rule.sequences)
      ? rule.sequences
      : Array.isArray(rule.patterns)
        ? rule.patterns
        : [],
  }));
}

function buildConfig({
  baseConfig,
  type,
  matchMode,
  groups,
  forbidden,
  allowExtraTokens,
  flagOverrides,
}) {
  const config = { ...baseConfig };
  const questionKind = TYPE_OPTIONS.find((item) => item.value === type)?.kind;

  if (questionKind === "command") {
    config.matchMode = matchMode;
    if (matchMode === "TOKEN_GROUPS") {
      config.groups = groups.map((group) => ({
        id: group.id,
        points: Number(group.points),
        anyOf: group.anyOf,
      }));
      config.forbidden = forbidden
        .filter((rule) => rule.values.length > 0)
        .map((rule) => ({
          id: rule.id,
          [rule.field]: rule.values,
          penalty: Number(rule.points),
        }));
      if (allowExtraTokens === "") delete config.allowExtraTokens;
      else config.allowExtraTokens = allowExtraTokens === "true";
    } else {
      delete config.groups;
      delete config.forbidden;
      delete config.allowExtraTokens;
    }
  } else if (questionKind === "written") {
    config.matchMode = "EXACT_AFTER_NORMALIZATION";
  }

  for (const [key, value] of Object.entries(flagOverrides)) {
    if (key === "unicodeNormalize") {
      if (value) config.unicodeNormalize = "NFKC";
      else delete config.unicodeNormalize;
    } else if (key === "ignoreCase") {
      config.caseSensitive = !value;
    } else {
      config[key] = value;
    }
  }

  return config;
}

function pointsInCents(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : 0;
}

function FlagCheckbox({ id, label, checked, onCheckedChange }) {
  return (
    <label htmlFor={id} className="flex min-h-9 items-center gap-2 text-sm">
      <Checkbox id={id} checked={checked} onCheckedChange={onCheckedChange} />
      <span>{label}</span>
    </label>
  );
}

export function QuestionForm({ assessmentId, question = null, onCancel }) {
  const isEditing = Boolean(question);
  const action = isEditing ? updateQuestion : createQuestion;
  const [state, formAction, isPending] = useActionState(action, null);
  const baseConfig = question?.gradingConfig ?? {};
  const [type, setType] = useState(question?.type ?? "SINGLE_CHOICE");
  const [points, setPoints] = useState(String(question?.points ?? "1"));
  const [groups, setGroups] = useState(() =>
    initialGroups(question, question?.points ?? "1"),
  );
  const [forbidden, setForbidden] = useState(() => initialForbidden(question));
  const [nextId, setNextId] = useState(
    Math.max(groups.length, forbidden.length) + 1,
  );
  const [flagOverrides, setFlagOverrides] = useState({});
  const [allowExtraTokens, setAllowExtraTokens] = useState(
    baseConfig.allowExtraTokens === undefined
      ? ""
      : String(baseConfig.allowExtraTokens),
  );
  const kind =
    TYPE_OPTIONS.find((option) => option.value === type)?.kind ?? "choice";
  const startingMode =
    baseConfig.matchMode ??
    (Array.isArray(baseConfig.groups) && baseConfig.groups.length > 0
      ? "TOKEN_GROUPS"
      : "EXACT_ONE_OF");
  const [matchMode, setMatchMode] = useState(startingMode);

  const config = buildConfig({
    baseConfig,
    type,
    matchMode,
    groups,
    forbidden,
    allowExtraTokens,
    flagOverrides,
  });

  const flagValues = {
    unicodeNormalize:
      flagOverrides.unicodeNormalize ??
      (baseConfig.unicodeNormalize === undefined ||
        baseConfig.unicodeNormalize === "NFKC"),
    trimWhitespace:
      flagOverrides.trimWhitespace ?? baseConfig.trimWhitespace ?? true,
    collapseWhitespace:
      flagOverrides.collapseWhitespace ?? baseConfig.collapseWhitespace ?? true,
    ignoreCase:
      flagOverrides.ignoreCase ??
      (baseConfig.caseSensitive === undefined
        ? true
        : !baseConfig.caseSensitive),
    stripAccents:
      flagOverrides.stripAccents ?? baseConfig.stripAccents ?? false,
  };

  const groupTotalCents = groups.reduce(
    (total, group) => total + pointsInCents(group.points),
    0,
  );
  const questionPointsCents = pointsInCents(points);
  const pointsMatch = groupTotalCents === questionPointsCents;
  const optionSlots = Array.from(
    { length: Math.max(SLOTS.length, question?.options?.length ?? 0) },
    (_, index) => index,
  );

  function updateFlag(name, checked) {
    setFlagOverrides((current) => ({ ...current, [name]: checked === true }));
  }

  function updateGroup(index, changes) {
    setGroups((current) =>
      current.map((group, groupIndex) =>
        groupIndex === index ? { ...group, ...changes } : group,
      ),
    );
  }

  function addGroup() {
    setGroups((current) => [
      ...current,
      { id: `g${nextId}`, points: "0", anyOf: [] },
    ]);
    setNextId((value) => value + 1);
  }

  function updateForbidden(index, changes) {
    setForbidden((current) =>
      current.map((rule, ruleIndex) =>
        ruleIndex === index ? { ...rule, ...changes } : rule,
      ),
    );
  }

  function addForbidden() {
    setForbidden((current) => [
      ...current,
      { id: `f${nextId}`, points: "0", field: "sequences", values: [] },
    ]);
    setNextId((value) => value + 1);
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="assessmentId" value={assessmentId} />
      {question ? (
        <input type="hidden" name="questionId" value={question.id} />
      ) : null}
      <input
        type="hidden"
        name="gradingConfig"
        value={JSON.stringify(config)}
      />

      {state?.success === false ? (
        <p
          role="alert"
          className="rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-3 py-2 text-sm text-topos-danger"
        >
          {state.message}
        </p>
      ) : null}

      {state?.success === true ? (
        <p
          role="status"
          className="rounded-topos-2 border border-border bg-muted px-3 py-2 text-sm"
        >
          {state.message}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <div className="space-y-1.5">
          <Label htmlFor="question-type">Type</Label>
          <select
            id="question-type"
            name="type"
            value={type}
            onChange={(event) => setType(event.target.value)}
            className="h-8 w-full rounded-topos-2 border border-input bg-transparent px-2 text-sm"
          >
            {TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="question-points">Points</Label>
          <Input
            id="question-points"
            name="points"
            type="number"
            min="0.01"
            step="0.01"
            value={points}
            onChange={(event) => setPoints(event.target.value)}
            required
            className="w-28"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="question-prompt">Prompt</Label>
        <textarea
          id="question-prompt"
          name="prompt"
          rows={3}
          maxLength={5000}
          defaultValue={question?.prompt ?? ""}
          required
          className={TEXTAREA_CLASS}
          placeholder="What are you asking?"
        />
      </div>

      {kind === "boolean" ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Correct answer</legend>
          <div className="flex gap-4">
            {[
              { value: "T", label: "True" },
              { value: "F", label: "False" },
            ].map((option) => (
              <label
                key={option.value}
                className="flex min-h-9 items-center gap-2 text-sm"
              >
                <input
                  type="radio"
                  name="tfCorrect"
                  value={option.value}
                  defaultChecked={
                    question?.options?.find((item) => item.isCorrect)?.key ===
                      option.value ||
                    (!question && option.value === "T")
                  }
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {kind === "choice" ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Options</legend>
          <p className="text-xs text-muted-foreground">
            Blank rows are ignored. Mark the correct option
            {type === "MULTIPLE_CHOICE" ? "s" : ""}.
          </p>
          <ul className="space-y-2">
            {optionSlots.map((slot) => {
              const key = String.fromCharCode(65 + slot);
              const existing = question?.options?.find(
                (option) => option.key === key,
              );
              return (
                <li key={slot} className="flex items-center gap-2">
                  <input type="hidden" name="optionKey" value={key} />
                  <span className="w-5 font-mono text-xs text-muted-foreground">
                    {key}
                  </span>
                  <Input
                    name="optionLabel"
                    aria-label={`Option ${key}`}
                    defaultValue={existing?.label ?? ""}
                    placeholder={`Option ${key}`}
                  />
                  <label className="flex min-h-9 shrink-0 items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      name="optionCorrect"
                      value={slot}
                      defaultChecked={existing?.isCorrect ?? false}
                    />
                    correct
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ) : null}

      {kind === "written" ? (
        <div className="space-y-1.5">
          <Label htmlFor="question-accepted">Accepted answers</Label>
          <textarea
            id="question-accepted"
            name="acceptedAnswers"
            rows={3}
            defaultValue={
              question?.acceptedAnswers
                ?.map((answer) => answer.value)
                .join("\n") ?? ""
            }
            className={`${TEXTAREA_CLASS} font-mono`}
            placeholder={
              type === "SHORT_TEXT"
                ? "One accepted answer per line"
                : "One accepted command per line"
            }
          />
          <p className="text-xs text-muted-foreground">
            {type === "SHORT_TEXT"
              ? "Matching is exact after the selected normalization steps."
              : "List every accepted form. Commands are never executed, and unlisted equivalent commands are not assumed correct."}
          </p>
        </div>
      ) : null}

      {kind === "command" ? (
        <fieldset className="space-y-4 rounded-topos-2 border border-border p-4">
          <legend className="px-1 text-sm font-medium">Command grading</legend>

          <div className="space-y-1.5">
            <Label htmlFor="question-match-mode">Match mode</Label>
            <select
              id="question-match-mode"
              name="matchMode"
              value={matchMode}
              onChange={(event) => setMatchMode(event.target.value)}
              className="h-8 w-full rounded-topos-2 border border-input bg-transparent px-2 text-sm sm:w-72"
            >
              <option value="EXACT_ONE_OF">Match one accepted command</option>
              <option value="TOKEN_GROUPS">
                Score required command groups
              </option>
            </select>
          </div>

          {matchMode === "TOKEN_GROUPS" ? (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                Each alternative must match a contiguous, ordered sequence of
                tokens. Groups are scored independently.
              </p>

              <div className="space-y-3">
                {groups.map((group, index) => (
                  <fieldset
                    key={group.id}
                    className="space-y-3 rounded-topos-2 border border-border p-3"
                  >
                    <legend className="px-1 text-sm font-medium">
                      Group {index + 1}
                    </legend>
                    <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
                      <div className="space-y-1.5">
                        <Label htmlFor={`group-${index}-answers`}>
                          Accepted forms, one per line
                        </Label>
                        <textarea
                          id={`group-${index}-answers`}
                          rows={3}
                          value={group.anyOf.join("\n")}
                          onChange={(event) =>
                            updateGroup(index, {
                              anyOf: parseLines(event.target.value),
                            })
                          }
                          className={`${TEXTAREA_CLASS} font-mono`}
                          placeholder="interface gi0/1\nint gigabitethernet0/1"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`group-${index}-points`}>Points</Label>
                        <Input
                          id={`group-${index}-points`}
                          aria-label={`Points for group ${index + 1}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={group.points}
                          onChange={(event) =>
                            updateGroup(index, { points: event.target.value })
                          }
                        />
                      </div>
                    </div>
                    {groups.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setGroups((current) =>
                            current.filter(
                              (_, groupIndex) => groupIndex !== index,
                            ),
                          )
                        }
                      >
                        Remove group {index + 1}
                      </Button>
                    ) : null}
                  </fieldset>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addGroup}
              >
                Add grading group
              </Button>

              <p
                role={pointsMatch ? "status" : "alert"}
                className={`text-sm ${pointsMatch ? "text-muted-foreground" : "text-topos-danger"}`}
                aria-live="polite"
              >
                Group total: {(groupTotalCents / 100).toFixed(2)} /{" "}
                {Number.isFinite(Number(points))
                  ? Number(points).toFixed(2)
                  : "0.00"}{" "}
                points.
                {pointsMatch
                  ? " Full credit is reachable."
                  : " The group total must equal the question points before publishing."}
              </p>

              <div className="space-y-2">
                <Label htmlFor="allow-extra-tokens">
                  Extra tokens in an answer
                </Label>
                <select
                  id="allow-extra-tokens"
                  value={allowExtraTokens}
                  onChange={(event) => setAllowExtraTokens(event.target.value)}
                  className="h-8 w-full rounded-topos-2 border border-input bg-transparent px-2 text-sm sm:w-72"
                >
                  <option value="">Leave unspecified</option>
                  <option value="true">
                    Allow tokens around a matched group
                  </option>
                  <option value="false">
                    Require the whole answer to match
                  </option>
                </select>
              </div>

              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-medium">Forbidden sequences</h3>
                  <p className="text-xs text-muted-foreground">
                    A matching sequence applies its penalty once, even if it
                    appears repeatedly.
                  </p>
                </div>
                {forbidden.map((rule, index) => (
                  <div
                    key={rule.id}
                    className="grid gap-3 rounded-topos-2 border border-border p-3 sm:grid-cols-[1fr_9rem_auto]"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor={`forbidden-${index}`}>
                        Sequences, one per line
                      </Label>
                      <textarea
                        id={`forbidden-${index}`}
                        rows={2}
                        value={rule.values.join("\n")}
                        onChange={(event) =>
                          updateForbidden(index, {
                            values: parseLines(event.target.value),
                          })
                        }
                        className={`${TEXTAREA_CLASS} font-mono`}
                        placeholder="shutdown"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`forbidden-penalty-${index}`}>
                        Penalty
                      </Label>
                      <Input
                        id={`forbidden-penalty-${index}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={rule.points}
                        onChange={(event) =>
                          updateForbidden(index, { points: event.target.value })
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setForbidden((current) =>
                          current.filter((_, ruleIndex) => ruleIndex !== index),
                        )
                      }
                      aria-label={`Remove forbidden sequence ${index + 1}`}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addForbidden}
                >
                  Add forbidden sequence
                </Button>
              </div>
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {kind === "written" || kind === "command" ? (
        <fieldset className="space-y-2 rounded-topos-2 border border-border p-4">
          <legend className="px-1 text-sm font-medium">
            Normalization options
          </legend>
          <p className="text-xs text-muted-foreground">
            Highlighted options are suggestions for new questions. They are not
            saved unless you change them.
          </p>
          {kind === "command" ? (
            <p className="text-xs text-muted-foreground">
              Command matching always trims and collapses whitespace and
              converts typographic quotes. Those steps cannot be disabled.
            </p>
          ) : null}
          <div className="grid gap-x-6 sm:grid-cols-2">
            {kind === "written" ? (
              <FlagCheckbox
                id="normalize-unicode"
                label="Normalize Unicode (NFKC)"
                checked={flagValues.unicodeNormalize}
                onCheckedChange={(value) =>
                  updateFlag("unicodeNormalize", value)
                }
              />
            ) : null}
            {kind === "written" ? (
              <>
                <FlagCheckbox
                  id="trim-whitespace"
                  label="Trim surrounding whitespace"
                  checked={flagValues.trimWhitespace}
                  onCheckedChange={(value) =>
                    updateFlag("trimWhitespace", value)
                  }
                />
                <FlagCheckbox
                  id="collapse-whitespace"
                  label="Collapse repeated whitespace"
                  checked={flagValues.collapseWhitespace}
                  onCheckedChange={(value) =>
                    updateFlag("collapseWhitespace", value)
                  }
                />
              </>
            ) : null}
            <FlagCheckbox
              id="ignore-case"
              label="Ignore letter case"
              checked={flagValues.ignoreCase}
              onCheckedChange={(value) => updateFlag("ignoreCase", value)}
            />
            {kind === "written" ? (
              <FlagCheckbox
                id="strip-accents"
                label="Ignore accents and diacritics"
                checked={flagValues.stripAccents}
                onCheckedChange={(value) => updateFlag("stripAccents", value)}
              />
            ) : null}
            {/*
              No "ignore comments" control. `stripComments` was withdrawn on
              2026-12-02 (option B of the Phase 2 Slice 2 review): it is no
              longer a known field, no question type strips comments, and
              offering the switch would promise matching behaviour that does not
              exist.

              The key is not dropped from stored configs. `buildConfig` starts
              from `{ ...baseConfig }`, so a question that already carries
              `stripComments` keeps it across an edit - as an unknown field with
              no effect, because the schema still passes unknown keys through.
            */}
          </div>
        </fieldset>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="question-explanation">Explanation (optional)</Label>
        <textarea
          id="question-explanation"
          name="explanation"
          rows={2}
          maxLength={5000}
          defaultValue={question?.explanation ?? ""}
          className={TEXTAREA_CLASS}
          placeholder="Shown to students after results are published."
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isPending}>
          {isPending
            ? isEditing
              ? "Saving..."
              : "Adding..."
            : isEditing
              ? "Save changes"
              : "Add question"}
        </Button>
        {onCancel ? (
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={onCancel}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
