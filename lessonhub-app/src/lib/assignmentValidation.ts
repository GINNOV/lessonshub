// file: src/lib/assignmentValidation.ts
import { AssignmentStatus } from "@prisma/client";

type SubmissionValidationResult =
  | { ok: true }
  | { ok: false; error: string; reason: "status" | "deadline" | "startDate" };

export function validateAssignmentForSubmission(assignment: {
  status: AssignmentStatus;
  deadline: Date;
  startDate?: Date;
}): SubmissionValidationResult {
  if (assignment.status !== AssignmentStatus.PENDING) {
    return {
      ok: false,
      error: "Assignment has already been submitted.",
      reason: "status",
    };
  }
  const now = new Date();
  if (assignment.startDate && now < assignment.startDate) {
    return {
      ok: false,
      error: "This assignment is not available yet.",
      reason: "startDate",
    };
  }
  if (now > assignment.deadline) {
    return {
      ok: false,
      error: "The deadline for this assignment has passed.",
      reason: "deadline",
    };
  }
  return { ok: true };
}
