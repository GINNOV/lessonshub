// Flipper completes in the same transaction that records the last verified match.
export function POST() {
  return Response.json({ error: 'Complete the game through the card selection endpoint.' }, { status: 410 });
}
