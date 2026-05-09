import { detectStream, jsonError, parseStreamRequest } from "@/lib/detection";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const payload = await parseStreamRequest(request);
    const result = await detectStream(payload);

    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
