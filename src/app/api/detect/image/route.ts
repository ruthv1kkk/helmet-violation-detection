import { detectUpload, jsonError, parseUpload } from "@/lib/detection";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const upload = await parseUpload(request, "image");
    const result = await detectUpload("image", upload);

    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
