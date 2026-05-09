import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { mkdir, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);
const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime", "video/x-matroska"]);
const RUNNER_TIMEOUT_MS = 45_000;

export type DetectionSource = "image" | "video" | "stream";
export type DetectionMode = "demo" | "yolo";
export type DetectionLabel = "helmet" | "no_helmet" | "person" | "motorcycle";

export type BoundingBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type Detection = {
  id: string;
  label: DetectionLabel;
  confidence: number;
  box: BoundingBox;
  severity: "info" | "warning" | "critical";
  timestamp: string;
};

export type DetectionSummary = {
  violationCount: number;
  helmetCount: number;
  personCount: number;
  averageConfidence: number;
};

export type DetectionResult = {
  requestId: string;
  mode: DetectionMode;
  demo: boolean;
  source: DetectionSource;
  status: "completed" | "processing" | "online" | "offline";
  processedAt: string;
  model: {
    name: string;
    configured: boolean;
    modelPath?: string;
  };
  summary: DetectionSummary;
  detections: Detection[];
  alerts: string[];
  stream?: {
    sourceType: "camera" | "rtsp";
    status: "connected" | "snapshot" | "unverified";
    message: string;
  };
};

export type UploadedAsset = {
  fileName: string;
  contentType: string;
  bytes: Buffer;
};

export type StreamPayload = {
  sourceType: "camera" | "rtsp";
  rtspUrl?: string;
  snapshotDataUrl?: string;
};

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function jsonError(error: unknown) {
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof Error ? error.message : "Unexpected detection error";

  return Response.json(
    {
      error: {
        message,
        status
      }
    },
    { status }
  );
}

export function getRuntimeMode(): DetectionMode {
  return process.env.YOLO_MODEL_PATH && process.env.YOLO_RUNNER_COMMAND ? "yolo" : "demo";
}

export async function parseUpload(request: Request, source: "image" | "video"): Promise<UploadedAsset> {
  let formData: FormData;

  try {
    formData = await request.formData();
  } catch {
    throw new HttpError(400, `${source} detection expects multipart form data with a file field.`);
  }

  const file = formData.get("file");

  if (!(file instanceof File)) {
    throw new HttpError(400, "Upload field 'file' is required.");
  }

  const allowed = source === "image" ? ALLOWED_IMAGE_TYPES : ALLOWED_VIDEO_TYPES;
  if (!allowed.has(file.type)) {
    throw new HttpError(415, `Unsupported ${source} type '${file.type || "unknown"}'.`);
  }

  if (file.size <= 0) {
    throw new HttpError(400, "Uploaded file is empty.");
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, "Upload exceeds the 80MB limit.");
  }

  const bytes = Buffer.from(await file.arrayBuffer());

  return {
    fileName: file.name || `${source}-upload`,
    contentType: file.type,
    bytes
  };
}

export async function parseStreamRequest(request: Request): Promise<StreamPayload> {
  let payload: Partial<StreamPayload>;

  try {
    payload = await request.json();
  } catch {
    throw new HttpError(400, "Stream detection expects a JSON body.");
  }

  if (payload.sourceType !== "camera" && payload.sourceType !== "rtsp") {
    throw new HttpError(400, "sourceType must be 'camera' or 'rtsp'.");
  }

  if (payload.sourceType === "rtsp") {
    if (!payload.rtspUrl) {
      throw new HttpError(400, "rtspUrl is required for RTSP detection.");
    }

    assertSafeStreamUrl(payload.rtspUrl);
  }

  if (payload.sourceType === "camera" && payload.snapshotDataUrl && !payload.snapshotDataUrl.startsWith("data:image/")) {
    throw new HttpError(400, "Camera snapshot must be a data:image URL.");
  }

  return payload as StreamPayload;
}

export async function detectUpload(source: "image" | "video", asset: UploadedAsset): Promise<DetectionResult> {
  if (getRuntimeMode() === "yolo") {
    return runYoloForUpload(source, asset);
  }

  return buildMockResult(source, `${asset.fileName}:${asset.bytes.length}:${asset.contentType}`);
}

export async function detectStream(payload: StreamPayload): Promise<DetectionResult> {
  if (getRuntimeMode() === "yolo") {
    return runYoloForStream(payload);
  }

  const result = buildMockResult("stream", `${payload.sourceType}:${payload.rtspUrl ?? payload.snapshotDataUrl?.slice(0, 64) ?? "camera"}`);

  return {
    ...result,
    status: "online",
    stream: {
      sourceType: payload.sourceType,
      status: payload.sourceType === "rtsp" ? "unverified" : "snapshot",
      message:
        payload.sourceType === "rtsp"
          ? "RTSP endpoint accepted for demo inference; configure YOLO to verify live frames."
          : "Camera snapshot analyzed in demo mode."
    }
  };
}

async function runYoloForUpload(source: DetectionSource, asset: UploadedAsset): Promise<DetectionResult> {
  const extension = safeExtension(asset.fileName, source);
  const workspace = path.join(tmpdir(), `helmet-detect-${randomUUID()}`);
  const inputPath = path.join(workspace, `input${extension}`);

  await mkdir(workspace, { recursive: true });
  await writeFile(inputPath, asset.bytes);

  try {
    return await invokeYoloRunner(source, inputPath);
  } finally {
    await rm(workspace, { force: true, recursive: true });
  }
}

async function runYoloForStream(payload: StreamPayload): Promise<DetectionResult> {
  if (payload.sourceType === "rtsp") {
    const result = await invokeYoloRunner("stream", payload.rtspUrl ?? "");

    return {
      ...result,
      status: "online",
      stream: {
        sourceType: "rtsp",
        status: "connected",
        message: "RTSP source handed to the configured YOLO runner."
      }
    };
  }

  const workspace = path.join(tmpdir(), `helmet-camera-${randomUUID()}`);
  const inputPath = path.join(workspace, "snapshot.png");
  const base64 = payload.snapshotDataUrl?.split(",")[1];

  if (!base64) {
    throw new HttpError(400, "snapshotDataUrl is required for configured camera YOLO detection.");
  }

  await mkdir(workspace, { recursive: true });
  await writeFile(inputPath, Buffer.from(base64, "base64"));

  try {
    const result = await invokeYoloRunner("stream", inputPath);

    return {
      ...result,
      status: "online",
      stream: {
        sourceType: "camera",
        status: "snapshot",
        message: "Camera snapshot analyzed by the configured YOLO runner."
      }
    };
  } finally {
    await rm(workspace, { force: true, recursive: true });
  }
}

async function invokeYoloRunner(source: DetectionSource, input: string): Promise<DetectionResult> {
  const command = process.env.YOLO_RUNNER_COMMAND;
  const modelPath = process.env.YOLO_MODEL_PATH;

  if (!command || !modelPath) {
    return buildMockResult(source, input);
  }

  assertSafeCommand(command);
  await assertReadableModel(modelPath);

  const args = ["--model", modelPath, "--source", source, "--input", input, "--format", "json"];
  const { stdout } = await execFileAsync(command, args, {
    timeout: RUNNER_TIMEOUT_MS,
    maxBuffer: 5 * 1024 * 1024,
    windowsHide: true
  });

  const parsed = parseRunnerOutput(stdout);
  const detections = normalizeDetections(parsed.detections ?? []);
  const summary = summarize(detections);

  return {
    requestId: randomUUID(),
    mode: "yolo",
    demo: false,
    source,
    status: source === "stream" ? "online" : "completed",
    processedAt: new Date().toISOString(),
    model: {
      name: parsed.modelName ?? path.basename(modelPath),
      configured: true,
      modelPath
    },
    summary,
    detections,
    alerts: buildAlerts(summary)
  };
}

function parseRunnerOutput(stdout: string): { modelName?: string; detections?: Partial<Detection>[] } {
  try {
    const parsed = JSON.parse(stdout);
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Runner JSON must be an object.");
    }

    return parsed;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Invalid JSON";
    throw new HttpError(502, `YOLO runner returned invalid JSON: ${reason}`);
  }
}

function normalizeDetections(items: Partial<Detection>[]): Detection[] {
  return items.slice(0, 80).map((item, index) => {
    const label = isDetectionLabel(item.label) ? item.label : "person";
    const confidence = clampNumber(item.confidence, 0, 1, 0.75);
    const box = normalizeBox(item.box);

    return {
      id: item.id ?? `yolo-${index + 1}`,
      label,
      confidence,
      box,
      severity: label === "no_helmet" ? "critical" : label === "person" ? "warning" : "info",
      timestamp: item.timestamp ?? new Date().toISOString()
    };
  });
}

function buildMockResult(source: DetectionSource, seedInput: string): DetectionResult {
  const seed = hashSeed(seedInput);
  const violationCount = 1 + (seed % 3);
  const helmetCount = 2 + ((seed >> 4) % 4);
  const personCount = violationCount + helmetCount + ((seed >> 7) % 2);
  const detections: Detection[] = [];
  const now = Date.now();

  for (let index = 0; index < personCount; index += 1) {
    const variant = hashSeed(`${seedInput}:person:${index}`);
    detections.push({
      id: `person-${index + 1}`,
      label: "person",
      confidence: roundConfidence(0.72 + (variant % 22) / 100),
      box: makeBox(variant, index),
      severity: "warning",
      timestamp: new Date(now - index * 1_250).toISOString()
    });
  }

  for (let index = 0; index < helmetCount; index += 1) {
    const variant = hashSeed(`${seedInput}:helmet:${index}`);
    detections.push({
      id: `helmet-${index + 1}`,
      label: "helmet",
      confidence: roundConfidence(0.78 + (variant % 18) / 100),
      box: makeHeadBox(makeBox(variant, index)),
      severity: "info",
      timestamp: new Date(now - index * 930).toISOString()
    });
  }

  for (let index = 0; index < violationCount; index += 1) {
    const variant = hashSeed(`${seedInput}:no-helmet:${index}`);
    detections.push({
      id: `violation-${index + 1}`,
      label: "no_helmet",
      confidence: roundConfidence(0.81 + (variant % 16) / 100),
      box: makeHeadBox(makeBox(variant, index + 2)),
      severity: "critical",
      timestamp: new Date(now - index * 740).toISOString()
    });
  }

  if (source !== "image") {
    const bikeSeed = hashSeed(`${seedInput}:motorcycle`);
    detections.push({
      id: "motorcycle-1",
      label: "motorcycle",
      confidence: roundConfidence(0.74 + (bikeSeed % 18) / 100),
      box: {
        x: 0.18,
        y: 0.62,
        width: 0.46,
        height: 0.22
      },
      severity: "info",
      timestamp: new Date(now - 2_100).toISOString()
    });
  }

  const summary = summarize(detections);

  return {
    requestId: randomUUID(),
    mode: "demo",
    demo: true,
    source,
    status: "completed",
    processedAt: new Date(now).toISOString(),
    model: {
      name: "Demo YOLOv8 Helmet Guard",
      configured: false
    },
    summary,
    detections,
    alerts: buildAlerts(summary)
  };
}

function summarize(detections: Detection[]): DetectionSummary {
  const violationCount = detections.filter((detection) => detection.label === "no_helmet").length;
  const helmetCount = detections.filter((detection) => detection.label === "helmet").length;
  const personCount = detections.filter((detection) => detection.label === "person").length;
  const averageConfidence = detections.length
    ? Math.round((detections.reduce((sum, detection) => sum + detection.confidence, 0) / detections.length) * 100) / 100
    : 0;

  return {
    violationCount,
    helmetCount,
    personCount,
    averageConfidence
  };
}

function buildAlerts(summary: DetectionSummary): string[] {
  if (summary.violationCount === 0) {
    return ["No helmet violations detected in the latest pass."];
  }

  return [
    `${summary.violationCount} no-helmet ${summary.violationCount === 1 ? "violation" : "violations"} detected.`,
    summary.violationCount >= 3 ? "High-risk cluster: dispatch safety supervisor." : "Log event and notify the zone operator."
  ];
}

function assertSafeCommand(command: string) {
  if (!/^[\w@%+=:,./-]+$/.test(command)) {
    throw new HttpError(500, "YOLO_RUNNER_COMMAND must be a single executable path without shell syntax.");
  }
}

async function assertReadableModel(modelPath: string) {
  if (!path.isAbsolute(modelPath)) {
    throw new HttpError(500, "YOLO_MODEL_PATH must be an absolute file path.");
  }

  try {
    const modelStat = await stat(modelPath);
    if (!modelStat.isFile()) {
      throw new Error("not a file");
    }
    await readFile(modelPath);
  } catch {
    throw new HttpError(500, "YOLO_MODEL_PATH is not readable by the server.");
  }
}

function assertSafeStreamUrl(urlValue: string) {
  let parsed: URL;

  try {
    parsed = new URL(urlValue);
  } catch {
    throw new HttpError(400, "rtspUrl must be a valid URL.");
  }

  if (!["rtsp:", "rtsps:", "http:", "https:"].includes(parsed.protocol)) {
    throw new HttpError(400, "rtspUrl protocol must be rtsp, rtsps, http, or https.");
  }

  if (!parsed.hostname || urlValue.length > 2_048) {
    throw new HttpError(400, "rtspUrl is invalid or too long.");
  }
}

function safeExtension(fileName: string, source: DetectionSource) {
  const extension = path.extname(fileName).toLowerCase();
  const fallback = source === "image" ? ".jpg" : ".mp4";

  if (!extension || extension.length > 8 || !/^[.a-z0-9]+$/.test(extension)) {
    return fallback;
  }

  return extension;
}

function hashSeed(input: string) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function makeBox(seed: number, index: number): BoundingBox {
  const x = 0.06 + (((seed >> 2) + index * 17) % 58) / 100;
  const y = 0.12 + (((seed >> 5) + index * 11) % 42) / 100;
  const width = 0.16 + ((seed >> 8) % 15) / 100;
  const height = 0.22 + ((seed >> 11) % 20) / 100;

  return {
    x: clampNumber(x, 0.02, 0.84, 0.1),
    y: clampNumber(y, 0.02, 0.72, 0.1),
    width: clampNumber(width, 0.08, 0.34, 0.18),
    height: clampNumber(height, 0.12, 0.42, 0.28)
  };
}

function makeHeadBox(personBox: BoundingBox): BoundingBox {
  return {
    x: clampNumber(personBox.x + personBox.width * 0.24, 0.02, 0.9, personBox.x),
    y: clampNumber(personBox.y - 0.02, 0.02, 0.86, personBox.y),
    width: clampNumber(personBox.width * 0.48, 0.07, 0.18, 0.1),
    height: clampNumber(personBox.height * 0.34, 0.07, 0.16, 0.1)
  };
}

function normalizeBox(box: Partial<BoundingBox> | undefined): BoundingBox {
  return {
    x: clampNumber(box?.x, 0, 1, 0.1),
    y: clampNumber(box?.y, 0, 1, 0.1),
    width: clampNumber(box?.width, 0.01, 1, 0.2),
    height: clampNumber(box?.height, 0.01, 1, 0.2)
  };
}

function isDetectionLabel(label: unknown): label is DetectionLabel {
  return label === "helmet" || label === "no_helmet" || label === "person" || label === "motorcycle";
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, value));
}

function roundConfidence(value: number): number {
  return Math.round(value * 100) / 100;
}
