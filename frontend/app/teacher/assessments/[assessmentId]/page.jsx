import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { fetchAssessment } from "@/actions/assessment-queries";
import { fetchUser } from "@/actions/auth-queries";
import { fetchQuestions } from "@/actions/question-queries";
import { AlertPanel } from "@/components/ui/alert-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { QuestionDelete } from "./QuestionDelete";
import { QuestionEditor } from "./QuestionEditor";
import { QuestionForm } from "./QuestionForm";

export const metadata = { title: "Assessment" };

const TYPE_LABELS = {
  SINGLE_CHOICE: "Single choice",
  MULTIPLE_CHOICE: "Multiple choice",
  TRUE_FALSE: "True / false",
  SHORT_TEXT: "Short text",
  POWERSHELL: "PowerShell",
  LINUX_SHELL: "Linux shell",
  CISCO_CLI: "Cisco CLI",
};

/**
 * `/teacher/assessments/[assessmentId]` — the draft's questions.
 *
 * The editor is draft-only by construction: the backend refuses every write to a
 * published version (BR-4.10), so a published assessment renders its questions
 * read-only and offers no form. Showing a form that could only fail would be
 * worse than not showing one.
 *
 * Ownership is not decided here: `fetchAssessment` answers `not-found` for
 * another teacher's row, and that becomes `notFound()` — the same leak-free
 * answer the class detail page gives.
 */
export default async function AssessmentDetailPage({ params }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const { assessmentId } = await params;

  const [assessmentResult, questionResult] = await Promise.all([
    fetchAssessment(assessmentId),
    fetchQuestions(assessmentId),
  ]);

  if (assessmentResult.state === "unauthenticated") redirect("/auth/login");
  if (assessmentResult.state === "not-found") notFound();
  if (questionResult.state === "unauthenticated") redirect("/auth/login");

  if (assessmentResult.state === "error") {
    return (
      <div className="space-y-6">
        <Button asChild variant="outline" size="sm">
          <Link href="/teacher/assessments">Back to assessments</Link>
        </Button>
        <AlertPanel
          tone="danger"
          headingLevel={1}
          title="This assessment could not be loaded"
        >
          {assessmentResult.message || "The request to the server failed."}
        </AlertPanel>
      </div>
    );
  }

  const assessment = assessmentResult.assessment;
  const questions = questionResult.questions;
  const editable = assessment.status === "DRAFT";

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "Assessments", href: "/teacher/assessments" },
          { label: assessment.title || "Untitled" },
        ]}
        title={assessment.title || "Untitled"}
        description={
          assessment.description ||
          "No description has been added to this assessment."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/teacher/assessments/${assessmentId}/submissions`}>
                Results
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/teacher/assessments">Back to assessments</Link>
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <StatusPill
            tone={assessment.status === "PUBLISHED" ? "success" : "neutral"}
            size="sm"
          >
            {assessment.status === "PUBLISHED"
              ? "Published"
              : assessment.status === "ARCHIVED"
                ? "Archived"
                : "Draft"}
          </StatusPill>
          <span className="text-xs text-topos-ink-subtle">
            {TYPE_LABELS[assessment.type] ?? assessment.type} ·{" "}
            {assessment.totalPoints} point
            {assessment.totalPoints === 1 ? "" : "s"} · version{" "}
            {assessment.versionNumber ?? 1}
          </span>
        </div>
      </PageHeader>

      {editable ? null : (
        <p className="rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-xs/relaxed text-topos-ink-muted">
          This assessment is {assessment.status.toLowerCase()}. Its questions
          are frozen — publishing makes a version immutable — so they are shown
          read-only.
        </p>
      )}

      <section aria-labelledby="questions" className="space-y-3">
        <h2
          id="questions"
          className="font-topos-display text-lg font-semibold text-topos-ink"
        >
          Questions
        </h2>

        {questionResult.state === "error" ? (
          <AlertPanel tone="danger" title="The questions could not be loaded">
            {questionResult.message}
          </AlertPanel>
        ) : questions.length === 0 ? (
          <EmptyState
            title="No questions yet"
            description="A question carries a prompt, the points it is worth, and how it is graded. Add the first one below."
          />
        ) : (
          <ol className="divide-y divide-topos-line border-y border-topos-line">
            {questions.map((question) => (
              <li key={question.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-topos-ink">
                      <span className="mr-2 font-mono text-xs text-topos-ink-subtle tabular-nums">
                        {question.position}.
                      </span>
                      {question.prompt}
                    </p>
                    <p className="mt-1 font-mono text-[11px] tracking-[0.14em] text-topos-ink-subtle uppercase tabular-nums">
                      {TYPE_LABELS[question.type] ?? question.type} ·{" "}
                      {question.points} point
                      {question.points === 1 ? "" : "s"}
                    </p>
                  </div>

                  {editable ? (
                    <div className="flex items-center gap-2">
                      <QuestionEditor
                        assessmentId={assessment.id}
                        question={question}
                      />
                      <QuestionDelete
                        assessmentId={assessment.id}
                        questionId={question.id}
                        position={question.position}
                      />
                    </div>
                  ) : null}
                </div>

                {question.options.length > 0 ? (
                  <ul className="mt-3 space-y-1 text-xs">
                    {question.options.map((option) => (
                      <li
                        key={option.key}
                        className={
                          option.isCorrect
                            ? "font-medium text-topos-ink"
                            : "text-topos-ink-muted"
                        }
                      >
                        <span className="mr-1.5 font-mono">{option.key}</span>
                        {option.label}
                        {option.isCorrect ? (
                          <span className="ml-1.5 text-topos-ink-subtle">
                            (correct)
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}

                {question.acceptedAnswers.length > 0 ? (
                  <div className="mt-3">
                    <p className="text-[11px] font-medium tracking-[0.14em] text-topos-ink-subtle uppercase">
                      Accepted answers
                    </p>
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {question.acceptedAnswers.map((answer) => (
                        <li
                          key={answer.position}
                          className="font-mono text-topos-ink-muted"
                        >
                          {answer.value}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {question.explanation ? (
                  <p className="mt-3 text-xs/relaxed text-topos-ink-muted">
                    {question.explanation}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      {editable ? (
        <Card>
          <CardHeader>
            <h2
              id="add-question"
              className="font-topos-display text-sm font-semibold text-topos-ink"
            >
              Add a question
            </h2>
          </CardHeader>
          <CardContent>
            <QuestionForm assessmentId={assessment.id} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
