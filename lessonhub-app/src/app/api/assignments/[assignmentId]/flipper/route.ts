import { auth } from '@/auth';
import { Role } from '@prisma/client';
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags';
import { isGameRunId, readFlipperSelection, recordGameEvent } from '@/lib/game-rewards';

export async function POST(request: Request, { params }: { params: Promise<{ assignmentId: string }> }) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.STUDENT) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { assignmentId } = await params;
  const { runId, sequence, cards } = await request.json().catch(() => null) ?? {};
  const first = Array.isArray(cards) && cards.length === 2 ? readFlipperSelection(cards[0]) : null;
  const second = Array.isArray(cards) && cards.length === 2 ? readFlipperSelection(cards[1]) : null;
  if (!isGameRunId(runId) || !Number.isInteger(sequence) || sequence < 0 || sequence >= 2_147_483_647 ||
      !first || !second) {
    return Response.json({ error: 'Invalid card selection.' }, { status: 400 });
  }

  try {
    const result = await recordGameEvent(
      { assignmentId, studentId: session.user.id, runId },
      sequence,
      { game: 'flipper', cards: [first, second] },
    );
    if (result.ok && result.data.correct) revalidateStudentAssignmentViews({ assignmentId, studentId: session.user.id });
    return result.ok ? Response.json(result.data) : Response.json({ error: result.error }, { status: result.status });
  } catch (error) {
    console.error('FLIPPER_MATCH_SCORE_ERROR', error);
    return Response.json({ error: 'Failed to record Flipper turn.' }, { status: 500 });
  }
}
