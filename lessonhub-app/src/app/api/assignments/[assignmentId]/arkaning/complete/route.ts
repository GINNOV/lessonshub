import { auth } from '@/auth';
import { Role } from '@prisma/client';
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags';
import { completeArkaningRun, isGameRunId } from '@/lib/game-rewards';

export async function POST(request: Request, { params }: { params: Promise<{ assignmentId: string }> }) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.STUDENT) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { assignmentId } = await params;
  const { runId, outcome } = await request.json().catch(() => null) ?? {};
  if (!isGameRunId(runId) || (outcome !== 'win' && outcome !== 'lose')) {
    return Response.json({ error: 'Invalid game result.' }, { status: 400 });
  }

  try {
    const result = await completeArkaningRun({ assignmentId, studentId: session.user.id, runId }, outcome);
    if (result.ok) revalidateStudentAssignmentViews({ assignmentId, studentId: session.user.id });
    return result.ok
      ? Response.json({ success: true })
      : Response.json({ error: result.error }, { status: result.status });
  } catch (error) {
    console.error('ARKANING_ASSIGNMENT_COMPLETE_ERROR', error);
    return Response.json({ error: 'Failed to complete ArkanING.' }, { status: 500 });
  }
}
