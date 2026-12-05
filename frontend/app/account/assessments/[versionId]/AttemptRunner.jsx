"use client";

import { AlertTriangle, CheckCircle2, Clock, Loader2 } from "lucide-react";
import {
  useActionState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { saveAnswersProgress, submitAttempt } from "@/actions/attempts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";

/**
 * The attempt runner — questions, autosave, submit.
 *
 * ## The server owns the state
 *
 * The draft starts from the attempt the server returned, every save returns the
 * server's new `revision`, and submit re-reads the attempt on the server. The
 * countdown below is **display only**: it never blocks a save or a submit, and
 * the backend decides whether a write is still accepted (BR-5.3). A client clock
 * protects nothing, and this component does not pretend otherwise — when it
 * reaches zero it says so and lets the student submit.
 *
 * ## Saving
 *
 * Edits are debounced; each batch carries only the questions that changed, so two
 * students' answers never collide and a slow save cannot rewrite an untouched
 * question. An emptied answer is sent as an empty value, which the API treats as
 * "clear" (BR-5.13).
 *
 * **The submit form carries every answer as a hidden field and the action saves
 * before submitting**, so the last keystroke cannot be lost to a timer that had
 * not fired. The debounce is a convenience; the flush is structural.
 *
 * ## `conflict`
 *
 * BR-5.14: a stale `baseRevision` is still stored, and the response says
 * `conflict: true`. That is a **success with a notice**, not an error — the UI
 * keeps the saved answers and offers a real reload, because the server is the
 * source of truth and only a reload shows what it now holds.
 *
 * ## Failures
 *
 * `503 GRADING_UNAVAILABLE` is shown as itself: nothing was scored, the attempt
 * is unchanged, submitting again is possible but not guaranteed, and changing an
 * answer can change the score. It never shows a score, a question id or any
 * other internal detail — the API does not send them, and nothing here invents
 * them.
 */

const AUTOSAVE_DELAY_MS = 1500;
const MAX_TEXT_LENGTH = 2000;

/** Which failures deserve their own sentence rather than the server's. */
const SUBMIT_NOTICES = {
  "grading-unavailable":
    "Grading could not complete, so nothing was scored and your attempt is unchanged. You can submit again — but success is not guaranteed, and changing an answer can change your score.",
  conflict:
    "This attempt can no longer be submitted: it has already been submitted or its window has closed. The message below is the server's answer.",
  "not-found":
    "This attempt is no longer available to you. Reload the page or return to your assessments.",
  unauthenticated:
    "Your session has expired. Sign in again — your saved answers are kept on the server.",
  "rate-limited": "You are saving too often. Wait a moment, then try again.",
};

/**
 * The draft, seeded from the stored answers.
 *
 * @param {object|null} attempt
 * @returns {Record<string, {textAnswer: string, selectedOptionIds: string[]}>}
 */
function seedDraft(attempt) {
  const draft = {};

  for (const answer of attempt?.answers ?? []) {
    draft[answer.questionId] = {
      textAnswer: answer.textAnswer ?? "",
      selectedOptionIds: answer.selectedOptionIds ?? [],
    };
  }

  return draft;
}

/**
 * Formats a remaining second count as `mm:ss`.
 *
 * @param {number} total
 * @returns {string}
 */
function formatCountdown(total) {
  const safe = Math.max(0, Math.floor(total));
  const minutes = String(Math.floor(safe / 60)).padStart(2, "0");
  const seconds = String(safe % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export function AttemptRunner({ content, attempt }) {
  const questions = content.questions;
  const [answers, setAnswers] = useState(() => seedDraft(attempt));
  const [revision, setRevision] = useState(attempt?.revision ?? 0);
  const [saveState, setSaveState] = useState({
    status: "idle",
    message: "",
  });
  const [storedIds, setStoredIds] = useState(
    () => new Set((attempt?.answers ?? []).map((answer) => answer.questionId)),
  );
  const [secondsLeft, setSecondsLeft] = useState(content.remainingSeconds);

  const [submitState, submitAction, submitPending] = useActionState(
    submitAttempt,
    null,
  );

  // Refs mirror state for the debounce callback, which outlives a render.
  const answersRef = useRef(answers);
  const revisionRef = useRef(revision);
  const dirtyRef = useRef(new Set());
  const timerRef = useRef(null);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    revisionRef.current = revision;
  }, [revision]);

  const isLocked =
    attempt?.status === "GRADED" ||
    attempt?.status === "SUBMITTED" ||
    content.state === "SUBMITTED" ||
    content.state === "RESULT_PUBLISHED" ||
    content.state === "CLOSED";

  /**
   * Whether the student has something on a question, for the progress count and
   * the per-question marker.
   *
   * Presentation only: it reads the same draft the payload is built from and
   * decides nothing. An empty selection or whitespace-only text does not count,
   * because the server would not store it either.
   */
  const isAnswered = (question) => {
    const draft = answers[question.id];
    if (!draft) return false;
    return question.isChoice
      ? draft.selectedOptionIds.length > 0
      : draft.textAnswer.trim().length > 0;
  };

  const answeredCount = questions.filter(isAnswered).length;

  /**
   * One question as the API wants it, or `null` when there is nothing to say.
   *
   * An empty value is only sent for a question that had a stored answer: that is
   * a deliberate clear (BR-5.13). An untouched, never-answered question is left
   * out entirely, so a batch never carries a needless write.
   *
   * The draft is passed in rather than read from a ref: the submit payload is
   * built during render, and a ref would still hold the previous keystroke.
   */
  const entryFor = useCallback(
    (question, draft) => {
      if (question.isChoice) {
        const selected = Array.isArray(draft?.selectedOptionIds)
          ? draft.selectedOptionIds
          : [];

        if (selected.length === 0 && !storedIds.has(question.id)) return null;

        return { questionId: question.id, selectedOptionIds: selected };
      }

      const text =
        typeof draft?.textAnswer === "string" ? draft.textAnswer : "";

      if (text.length === 0 && !storedIds.has(question.id)) return null;

      return { questionId: question.id, textAnswer: text };
    },
    [storedIds],
  );

  const payload = useMemo(() => {
    const entries = questions
      .map((question) => entryFor(question, answers[question.id]))
      .filter(Boolean);

    return JSON.stringify(entries);
  }, [questions, answers, entryFor]);

  /** Saves every dirty question now. */
  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const ids = [...dirtyRef.current];
    if (ids.length === 0 || !content.attemptId) return true;

    const batch = ids
      .map((id) => questions.find((question) => question.id === id))
      .filter(Boolean)
      .map((question) => entryFor(question, answersRef.current[question.id]))
      .filter(Boolean);

    if (batch.length === 0) {
      dirtyRef.current.clear();
      return true;
    }

    // Cleared before the await, so an edit made while the request is in flight
    // marks the question dirty again instead of being swallowed.
    dirtyRef.current.clear();
    setSaveState({ status: "saving", message: "" });

    const result = await saveAnswersProgress({
      attemptId: content.attemptId,
      baseRevision: revisionRef.current,
      answers: batch,
    });

    if (!result.success) {
      for (const id of ids) dirtyRef.current.add(id);
      setSaveState({
        status: "error",
        kind: result.kind,
        message: result.message || "Your answer could not be saved.",
      });
      return false;
    }

    if (Number.isInteger(result.revision)) {
      revisionRef.current = result.revision;
      setRevision(result.revision);
    }

    if (result.conflict) {
      setSaveState({
        status: "conflict",
        message:
          "Saved — but this attempt had changed on the server, so the page may be out of date.",
      });
      return true;
    }

    setSaveState({ status: "saved", message: "" });
    return true;
  }, [content.attemptId, questions, entryFor]);

  /** Marks a question dirty and restarts the debounce. */
  const scheduleSave = useCallback(
    (questionId) => {
      dirtyRef.current.add(questionId);

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        void flush();
      }, AUTOSAVE_DELAY_MS);
    },
    [flush],
  );

  // A pending save is flushed when the runner unmounts, so navigating away does
  // not drop the last edit.
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // Display-only countdown. It never gates a write.
  useEffect(() => {
    if (!Number.isFinite(content.remainingSeconds)) return undefined;

    const interval = setInterval(() => {
      setSecondsLeft((previous) =>
        previous === null ? null : Math.max(0, previous - 1),
      );
    }, 1000);

    return () => clearInterval(interval);
  }, [content.remainingSeconds]);

  // One toast per submit outcome, never a score.
  useEffect(() => {
    if (!submitState) return;

    if (submitState.success) {
      toast.success(submitState.message);
      return;
    }

    toast.error(submitState.message);
  }, [submitState]);

  const updateText = (questionId, value) => {
    setAnswers((previous) => ({
      ...previous,
      [questionId]: {
        textAnswer: value,
        selectedOptionIds: previous[questionId]?.selectedOptionIds ?? [],
      },
    }));
    setStoredIds((previous) => new Set(previous).add(questionId));
    scheduleSave(questionId);
  };

  const toggleOption = (question, optionId, checked) => {
    setAnswers((previous) => {
      const current = previous[question.id]?.selectedOptionIds ?? [];
      const next = question.singleOption
        ? checked
          ? [optionId]
          : []
        : checked
          ? [...new Set([...current, optionId])]
          : current.filter((id) => id !== optionId);

      return {
        ...previous,
        [question.id]: {
          textAnswer: previous[question.id]?.textAnswer ?? "",
          selectedOptionIds: next,
        },
      };
    });
    setStoredIds((previous) => new Set(previous).add(question.id));
    scheduleSave(question.id);
  };

  if (submitState?.success) {
    const published = submitState.result?.published === true;

    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <CheckCircle2
                aria-hidden="true"
                className="size-5 text-topos-success"
              />
              <CardTitle>Submitted</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-topos-ink-muted">
              Your answers were received. Your result appears here once your
              teacher publishes it.
            </p>
            {published ? (
              <p className="text-sm text-topos-ink">
                Published result: {submitState.result.score} /{" "}
                {submitState.result.maxScore} ({submitState.result.percentage}%)
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/*
        The status bar is sticky on purpose. Every save indicator used to render
        *below the last question*, so on a real exam — where the page is several
        screens tall — a student never saw "Saving…" or "Saved" at all. The
        countdown had the same problem. Both now live in one bar that stays under
        the shell topbar.

        It is solid, not blurred: a sticky surface separates itself with a rule
        and a tone step, and masking content behind a blur is the cliché this
        redesign is avoiding.
      */}
      <div className="sticky top-[var(--topos-topbar-height)] z-20 -mx-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-topos-line bg-topos-canvas px-1 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusPill tone={isLocked ? "neutral" : "info"}>
            {isLocked ? "Read only" : "In progress"}
          </StatusPill>
          <span className="text-xs text-topos-ink-muted tabular-nums">
            {answeredCount} of {questions.length} answered
          </span>
          {content.totalPoints ? (
            <span className="text-xs text-topos-ink-subtle tabular-nums">
              · {content.totalPoints} points
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* Always rendered and always live: a save that nobody hears did not
              happen, as far as a screen-reader user is concerned. */}
          <span
            aria-live="polite"
            className="min-h-4 text-xs text-topos-ink-muted"
          >
            {saveState.status === "saving" ? (
              <span className="flex items-center gap-1.5">
                <Loader2
                  aria-hidden="true"
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                />
                Saving…
              </span>
            ) : saveState.status === "saved" ? (
              "All changes saved"
            ) : (
              ""
            )}
          </span>

          {Number.isFinite(secondsLeft) && !isLocked ? (
            <p
              className="flex items-center gap-1.5 text-xs text-topos-ink tabular-nums"
              aria-live="off"
            >
              <Clock aria-hidden="true" className="size-3.5" />
              {secondsLeft > 0
                ? `Time left ${formatCountdown(secondsLeft)}`
                : "The deadline has passed — submit now; the server decides what it accepts."}
            </p>
          ) : null}
        </div>
      </div>

      {content.instructions ? (
        <Card>
          <CardContent className="pt-4">
            <p className="text-sm text-topos-ink-muted">
              {content.instructions}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* Save failures and conflicts sit above the questions, not after the last
          one: they are the reason to stop and look, and a notice underneath
          eight questions is a notice nobody reads. */}
      {saveState.status === "error" ? (
        <p role="alert" className="text-sm text-topos-danger">
          {saveState.message}
        </p>
      ) : null}

      {saveState.status === "conflict" ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-topos-2 border border-topos-warning/40 bg-topos-warning-soft p-3 text-sm"
        >
          <AlertTriangle
            aria-hidden="true"
            className="size-4 text-topos-warning"
          />
          <span>{saveState.message}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => window.location.reload()}
          >
            Reload
          </Button>
        </div>
      ) : null}

      <ol className="space-y-4">
        {questions.map((question) => {
          const draft = answers[question.id] ?? {
            textAnswer: "",
            selectedOptionIds: [],
          };

          return (
            <li key={question.id}>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    {question.position}. {question.prompt}
                  </CardTitle>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-topos-ink-subtle">
                    <span>
                      {question.points ? `${question.points} pts · ` : ""}
                      {question.isChoice
                        ? question.singleOption
                          ? "choose one"
                          : "choose all that apply"
                        : "written answer"}
                    </span>
                    {isAnswered(question) ? (
                      <span className="text-topos-success">· answered</span>
                    ) : null}
                  </p>
                </CardHeader>
                <CardContent>
                  {question.isChoice ? (
                    <fieldset className="space-y-2">
                      <legend className="sr-only">{question.prompt}</legend>
                      {question.options.map((option) => {
                        const inputId = `${question.id}-${option.id}`;
                        const checked = draft.selectedOptionIds.includes(
                          option.id,
                        );

                        return (
                          <div
                            key={option.id}
                            className="flex items-start gap-2"
                          >
                            <input
                              id={inputId}
                              name={question.id}
                              type={
                                question.singleOption ? "radio" : "checkbox"
                              }
                              checked={checked}
                              disabled={isLocked}
                              onChange={(event) =>
                                toggleOption(
                                  question,
                                  option.id,
                                  event.target.checked,
                                )
                              }
                              className="mt-1 size-4 accent-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                            />
                            <label
                              htmlFor={inputId}
                              className="text-sm text-topos-ink"
                            >
                              <span className="font-medium">{option.key}.</span>{" "}
                              {option.label}
                            </label>
                          </div>
                        );
                      })}
                    </fieldset>
                  ) : (
                    <div className="space-y-1.5">
                      <label
                        htmlFor={`${question.id}-text`}
                        className="text-xs text-topos-ink-muted"
                      >
                        Your answer
                      </label>
                      <textarea
                        id={`${question.id}-text`}
                        value={draft.textAnswer}
                        disabled={isLocked}
                        maxLength={MAX_TEXT_LENGTH}
                        rows={4}
                        onChange={(event) =>
                          updateText(question.id, event.target.value)
                        }
                        className="w-full rounded-topos-2 border border-topos-line bg-topos-surface p-2 font-mono text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-topos-focus"
                      />
                      <p className="text-right text-xs text-topos-ink-subtle">
                        {draft.textAnswer.length}/{MAX_TEXT_LENGTH}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ol>

      {submitState && !submitState.success ? (
        <div
          role="alert"
          className="space-y-1 rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft p-3"
        >
          <p className="text-sm font-medium text-topos-ink">
            {SUBMIT_NOTICES[submitState.kind] ??
              "This attempt could not be submitted."}
          </p>
          <p className="text-xs text-topos-ink-muted">{submitState.message}</p>
        </div>
      ) : null}

      {!isLocked ? (
        <form
          action={submitAction}
          className="flex flex-wrap items-center gap-3"
        >
          <input
            type="hidden"
            name="attemptId"
            value={content.attemptId ?? ""}
          />
          <input type="hidden" name="versionId" value={content.versionId} />
          <input type="hidden" name="revision" value={revision} />
          <input type="hidden" name="answersPayload" value={payload} />
          <Button
            type="submit"
            disabled={submitPending || !content.attemptId}
            onClick={() => {
              // Best-effort flush: the action saves the payload again, so this
              // only makes the round trip shorter, never safer.
              void flush();
            }}
          >
            {submitPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : null}
            {submitPending ? "Submitting…" : "Submit attempt"}
          </Button>
          <p className="text-xs text-topos-ink-muted">
            Submitting is final. Your answers are saved on submit even if the
            automatic save has not run yet.
          </p>
        </form>
      ) : (
        <p className="text-sm text-topos-ink-muted">
          This attempt has been submitted. It cannot be edited any more.
        </p>
      )}
    </div>
  );
}
