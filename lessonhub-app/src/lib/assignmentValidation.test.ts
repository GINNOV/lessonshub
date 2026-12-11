import { AssignmentStatus } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateAssignmentForSubmission } from './assignmentValidation';

describe('assignment submission window', () => {
  afterEach(() => vi.useRealTimers());

  it('opens at the scheduled start and closes after the deadline', () => {
    vi.useFakeTimers();
    const startDate = new Date('2026-03-26T14:00:00Z');
    const deadline = new Date('2026-03-26T16:00:00Z');
    const assignment = { status: AssignmentStatus.PENDING, deadline, startDate };

    vi.setSystemTime(new Date('2026-03-26T13:59:59Z'));
    expect(validateAssignmentForSubmission(assignment)).toMatchObject({ ok: false, reason: 'startDate' });

    vi.setSystemTime(startDate);
    expect(validateAssignmentForSubmission(assignment)).toEqual({ ok: true });

    vi.setSystemTime(new Date('2026-03-26T16:00:01Z'));
    expect(validateAssignmentForSubmission(assignment)).toMatchObject({ ok: false, reason: 'deadline' });
  });
});
