"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { QuestionForm } from "./QuestionForm";

export function QuestionEditor({ assessmentId, question }) {
  const [isEditing, setIsEditing] = useState(false);

  if (!isEditing) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setIsEditing(true)}
        aria-label={`Edit question ${question.position}`}
      >
        Edit
      </Button>
    );
  }

  return (
    <div className="mt-4 rounded-topos-2 border border-border bg-background p-4">
      <h3 className="mb-4 text-sm font-semibold">Edit question</h3>
      <QuestionForm
        assessmentId={assessmentId}
        question={question}
        onCancel={() => setIsEditing(false)}
      />
    </div>
  );
}
