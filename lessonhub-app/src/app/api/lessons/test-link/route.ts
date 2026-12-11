import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { checkPublicLink } from '@/lib/public-link';
import { Role } from '@prisma/client';

export async function POST(request: Request) {
  const session = await auth();
  if (session?.user?.role !== Role.TEACHER && session?.user?.role !== Role.ADMIN) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (typeof body?.url !== 'string' || !body.url.trim()) {
    return NextResponse.json({ error: 'URL is required' }, { status: 400 });
  }

  try {
    return NextResponse.json(await checkPublicLink(body.url));
  } catch {
    return NextResponse.json({ success: false, error: 'Failed to fetch the URL' });
  }
}
