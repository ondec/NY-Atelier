import { twoStepBackend } from "../backend";
export const runtime = "nodejs";
const actions = ["setup", "confirm", "disable"] as const;
export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (!actions.includes(action as typeof actions[number])) return Response.json({ message: "Unavailable." }, { status: 404 });
  return twoStepBackend(request, action as typeof actions[number]);
}
