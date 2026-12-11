import { beforeEach, describe, expect, it, vi } from "vitest";
import { failAssignment } from "./lessonActions";

const { tx, transaction, revalidatePath, sendEmail, getEmailTemplateByName } = vi.hoisted(() => ({
  tx: { assignment: { findUnique: vi.fn(), update: vi.fn() }, $queryRaw: vi.fn() },
  transaction: vi.fn(),
  revalidatePath: vi.fn(),
  sendEmail: vi.fn(),
  getEmailTemplateByName: vi.fn(),
}));

vi.unmock("@/actions/lessonActions");
vi.mock("@/auth", () => ({
  auth: async () => ({ user: { id: "teacher-a", role: "TEACHER" } }),
}));
vi.mock("@/lib/prisma", () => ({ default: { $transaction: transaction } }));
vi.mock("next/cache", () => ({ revalidatePath, unstable_cache: vi.fn() }));
vi.mock("@/lib/email-templates.server", () => ({ sendEmail }));
vi.mock("./adminActions", () => ({ getEmailTemplateByName }));
vi.mock("./studentActions", () => ({ checkAndSendMilestoneEmail: vi.fn() }));

describe("failAssignment ownership", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    transaction.mockImplementation((work) => work(tx));
  });

  it("rejects an assignment outside the teacher's lesson ownership", async () => {
    tx.assignment.findUnique.mockResolvedValue(null);

    expect(await failAssignment("assignment-b")).toEqual({ success: false, error: "Assignment not found" });
    expect(tx.assignment.findUnique).toHaveBeenCalledWith({
      where: { id: "assignment-b", lesson: { teacherId: "teacher-a" } },
      select: { lessonId: true },
    });
    expect(tx.assignment.update).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects a lesson that changes ownership before the write lock is acquired", async () => {
    tx.assignment.findUnique.mockResolvedValueOnce({ lessonId: "lesson-a" });
    tx.$queryRaw.mockResolvedValue([]);

    expect(await failAssignment("assignment-a")).toEqual({ success: false, error: "Assignment not found" });
    expect(tx.assignment.update).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("preserves the deadline check for the owner", async () => {
    tx.assignment.findUnique.mockResolvedValueOnce({ lessonId: "lesson-a" });
    tx.$queryRaw.mockResolvedValue([{ id: "lesson-a" }]);
    tx.assignment.findUnique.mockResolvedValueOnce({ deadline: new Date(Date.now() + 60_000) });

    expect(await failAssignment("assignment-a")).toEqual({
      success: false,
      error: "Cannot fail an assignment before its deadline.",
    });
    expect(tx.assignment.update).not.toHaveBeenCalled();
  });

  it("lets the owner fail an overdue assignment and notify the student after commit", async () => {
    tx.assignment.findUnique.mockResolvedValueOnce({ lessonId: "lesson-a" });
    tx.$queryRaw.mockResolvedValue([{ id: "lesson-a" }]);
    tx.assignment.findUnique.mockResolvedValueOnce({ deadline: new Date(0) });
    tx.assignment.update.mockResolvedValue({
      id: "assignment-a",
      lessonId: "lesson-a",
      lesson: { title: "Lesson" },
      student: { name: "Student", email: "student@example.test" },
    });
    getEmailTemplateByName.mockResolvedValue({ buttonColor: null });
    transaction.mockImplementationOnce(async (work) => {
      const result = await work(tx);
      expect(sendEmail).not.toHaveBeenCalled();
      return result;
    });

    expect(await failAssignment("assignment-a")).toEqual({ success: true });
    expect(tx.assignment.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "assignment-a", lessonId: "lesson-a" },
      data: { status: "FAILED", score: -1 },
    }));
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "student@example.test" }));
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard/submissions/lesson-a");
  });
});
