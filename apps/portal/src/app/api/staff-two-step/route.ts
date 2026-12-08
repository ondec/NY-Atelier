import { twoStepBackend } from "./backend";
export const runtime = "nodejs";
export async function GET(request: Request) { return twoStepBackend(request, ""); }
