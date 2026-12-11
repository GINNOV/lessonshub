import { beforeEach, describe, expect, it, vi } from "vitest";
import { reassignLesson } from "./adminActions";

const { auth, updateLesson, revalidateAdminLessonViews } = vi.hoisted(() => ({
  auth: vi.fn(),
  updateLesson: vi.fn(),
  revalidateAdminLessonViews: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/prisma", () => ({ default: { lesson: { update: updateLesson } } }));
vi.mock("@/lib/cache-tags", () => ({ revalidateAdminLessonViews }));
vi.mock("@/lib/dailyLessonAutomation", () => ({ runDailyLessonAutomations: vi.fn() }));

describe("reassignLesson", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([null, { user: { id: "teacher-a", role: "TEACHER" } }])(
    "rejects a caller without admin privileges before changing the owner",
    async (session) => {
      auth.mockResolvedValue(session);

      expect(await reassignLesson("lesson-a", "teacher-b")).toEqual({ success: false, error: "Unauthorized" });
      expect(updateLesson).not.toHaveBeenCalled();
      expect(revalidateAdminLessonViews).not.toHaveBeenCalled();
    },
  );

  it.each([
    { role: "ADMIN", lessonOwner: "teacher-b" },
    { role: "TEACHER", hasAdminPortalAccess: true, lessonOwner: null },
  ])("lets an authorized $role manage lesson ownership", async ({ lessonOwner, ...admin }) => {
    auth.mockResolvedValue({ user: { id: "admin-actor", ...admin } });

    expect(await reassignLesson("lesson-a", lessonOwner)).toEqual({ success: true });
    expect(updateLesson).toHaveBeenCalledWith({ where: { id: "lesson-a" }, data: { teacherId: lessonOwner } });
    expect(revalidateAdminLessonViews).toHaveBeenCalledOnce();
  });
});
