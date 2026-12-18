// file: src/app/api/cron/daily/route.tsx
import { NextRequest, NextResponse } from 'next/server';
import { sendDeadlineReminders, sendWeeklySummaries } from '@/actions/cronActions';
import { runDailyLessonAutomations } from '@/lib/dailyLessonAutomation';
import { isAuthorizedCronRequest } from '@/lib/cronAuth';

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized cron request.' }, { status: 401 });
  }

  try {
    const [remindersResult, weeklyResult, dailyLessonAutomationResult] = await Promise.all([
      sendDeadlineReminders(),
      sendWeeklySummaries(),
      runDailyLessonAutomations(),
    ]);
    
    return NextResponse.json({
      ok: true,
      remindersResult,
      weeklyResult,
      dailyLessonAutomationResult,
    });
  } catch (error) {
    console.error("Cron job failed:", error);
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}
