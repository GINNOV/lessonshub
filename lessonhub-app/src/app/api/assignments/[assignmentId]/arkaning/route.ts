import { auth } from '@/auth';
import { Role } from '@prisma/client';
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags';
import { isGameRunId, recordGameEvent } from '@/lib/game-rewards';

export async function POST(request: Request, { params }: { params: Promise<{ assignmentId: string }> }) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.STUDENT) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { assignmentId } = await params;
  const { runId, sequence, questionIndex, choice } = await request.json().catch(() => null) ?? {};
  if (!isGameRunId(runId) || !Number.isInteger(sequence) || sequence < 0 || sequence >= 2_147_483_647 ||
      !Number.isSafeInteger(questionIndex) || questionIndex < 0 || (choice !== 'ing' && choice !== 'not-ing')) {
    return Response.json({ error: 'Invalid answer.' }, { status: 400 });
  }

  try {
    const result = await recordGameEvent(
      { assignmentId, studentId: session.user.id, runId },
      sequence,
      { game: 'arkaning', questionIndex, choice },
    );
    if (result.ok && result.data.credited) revalidateStudentAssignmentViews({ assignmentId, studentId: session.user.id });
    return result.ok ? Response.json(result.data) : Response.json({ error: result.error }, { status: result.status });
  } catch (error) {
    console.error('ARKANING_ASSIGNMENT_SCORE_ERROR', error);
    return Response.json({ error: 'Failed to record ArkanING score.' }, { status: 500 });
  }
}
