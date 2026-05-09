"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { ChangeEvent, Dispatch, DragEvent, FormEvent, ReactNode, SetStateAction } from "react";

type Workflow = "image" | "video" | "stream";
type DetectionLabel = "helmet" | "no_helmet" | "person" | "motorcycle";

type Detection = {
  id: string;
  label: DetectionLabel;
  confidence: number;
  box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  severity: "info" | "warning" | "critical";
  timestamp: string;
};

type DetectionResult = {
  requestId: string;
  mode: "demo" | "yolo";
  demo: boolean;
  source: Workflow;
  status: "completed" | "processing" | "online" | "offline";
  processedAt: string;
  model: {
    name: string;
    configured: boolean;
    modelPath?: string;
  };
  summary: {
    violationCount: number;
    helmetCount: number;
    personCount: number;
    averageConfidence: number;
  };
  detections: Detection[];
  alerts: string[];
  stream?: {
    sourceType: "camera" | "rtsp";
    status: "connected" | "snapshot" | "unverified";
    message: string;
  };
};

type UploadState = {
  file: File | null;
  previewUrl: string;
  progress: number;
  loading: boolean;
  error: string;
  result: DetectionResult | null;
};

const workflows: Array<{ id: Workflow; label: string; kicker: string }> = [
  { id: "image", label: "Image Upload", kicker: "Frame intel" },
  { id: "video", label: "Video Upload", kicker: "Clip sweep" },
  { id: "stream", label: "Camera / RTSP", kicker: "Live ops" }
];

const initialUploadState: UploadState = {
  file: null,
  previewUrl: "",
  progress: 0,
  loading: false,
  error: "",
  result: null
};

export default function Home() {
  const [activeWorkflow, setActiveWorkflow] = useState<Workflow>("image");
  const [imageState, setImageState] = useState<UploadState>(initialUploadState);
  const [videoState, setVideoState] = useState<UploadState>(initialUploadState);
  const [streamResult, setStreamResult] = useState<DetectionResult | null>(null);
  const [streamError, setStreamError] = useState("");
  const [streamLoading, setStreamLoading] = useState(false);
  const [rtspUrl, setRtspUrl] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const currentResult = activeWorkflow === "image" ? imageState.result : activeWorkflow === "video" ? videoState.result : streamResult;
  const demoMode = currentResult ? currentResult.demo : true;

  const startCamera = async () => {
    setStreamError("");
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch {
      setStreamError("Camera permission failed. Use HTTPS/localhost or try RTSP input.");
    }
  };

  const stopCamera = () => {
    const stream = videoRef.current?.srcObject;
    if (stream instanceof MediaStream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const detectCamera = async () => {
    setStreamError("");
    setStreamLoading(true);

    try {
      const snapshotDataUrl = captureSnapshot(videoRef.current, canvasRef.current);
      const result = await postJson("/api/detect/stream", { sourceType: "camera", snapshotDataUrl });
      setStreamResult(result);
    } catch (error) {
      setStreamError(error instanceof Error ? error.message : "Camera detection failed.");
    } finally {
      setStreamLoading(false);
    }
  };

  const detectRtsp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStreamError("");
    setStreamLoading(true);

    try {
      const result = await postJson("/api/detect/stream", { sourceType: "rtsp", rtspUrl });
      setStreamResult(result);
    } catch (error) {
      setStreamError(error instanceof Error ? error.message : "RTSP detection failed.");
    } finally {
      setStreamLoading(false);
    }
  };

  return (
    <main className="relative min-h-screen px-4 py-6 sm:px-6 lg:px-8">
      <div className="float-orb pointer-events-none fixed right-8 top-20 h-44 w-44 rounded-full bg-cyan-400/20 blur-3xl" />
      <div className="float-orb pointer-events-none fixed bottom-24 left-10 h-60 w-60 rounded-full bg-fuchsia-500/20 blur-3xl [animation-delay:1.3s]" />

      <section className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="glass neon-border overflow-hidden rounded-[2rem] p-5 sm:p-8">
          <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <div className="mb-5 flex flex-wrap items-center gap-3">
                <span className="rounded-full border border-cyan-300/40 bg-cyan-300/10 px-4 py-2 text-xs font-black uppercase tracking-[0.28em] text-cyan-100">
                  YOLO safety ops
                </span>
                <span className={`rounded-full border px-4 py-2 text-xs font-black uppercase tracking-[0.24em] ${demoMode ? "border-amber-300/40 bg-amber-300/10 text-amber-100" : "border-lime-300/40 bg-lime-300/10 text-lime-100"}`}>
                  {demoMode ? "Demo mode" : "YOLO configured"}
                </span>
              </div>
              <h1 className="text-4xl font-black tracking-[-0.06em] text-white sm:text-6xl lg:text-7xl">
                Helmet Violation <span className="bg-gradient-to-r from-cyan-200 via-fuchsia-300 to-lime-200 bg-clip-text text-transparent">Detection</span>
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-7 text-slate-300 sm:text-lg">
                Upload frames, scan clips, or watch live camera and RTSP feeds with a production-ready YOLO backend interface. No model configured? The app stays honest with deterministic demo detections.
              </p>
            </div>
            <div className="grid min-w-[18rem] grid-cols-3 gap-3">
              <HeroMetric label="Violations" value={currentResult?.summary.violationCount ?? 3} tone="danger" />
              <HeroMetric label="Helmets" value={currentResult?.summary.helmetCount ?? 6} tone="safe" />
              <HeroMetric label="Confidence" value={`${Math.round((currentResult?.summary.averageConfidence ?? 0.88) * 100)}%`} tone="energy" />
            </div>
          </div>
          <div className="scanline mt-8 h-px w-full" />
        </header>

        <div className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
          <section className="glass rounded-[2rem] p-4 sm:p-5">
            <nav className="grid gap-3 sm:grid-cols-3">
              {workflows.map((workflow) => (
                <button
                  key={workflow.id}
                  onClick={() => setActiveWorkflow(workflow.id)}
                  className={`group rounded-3xl border p-4 text-left transition duration-300 ${activeWorkflow === workflow.id ? "border-cyan-200/70 bg-white/15 shadow-[0_0_40px_rgba(49,247,255,0.14)]" : "border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]"}`}
                  type="button"
                >
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.26em] text-fuchsia-200/80">{workflow.kicker}</span>
                  <span className="mt-2 block text-lg font-black text-white">{workflow.label}</span>
                </button>
              ))}
            </nav>

            <div className="mt-5">
              {activeWorkflow === "image" && (
                <UploadWorkflow
                  accept="image/png,image/jpeg,image/webp"
                  endpoint="/api/detect/image"
                  state={imageState}
                  setState={setImageState}
                  title="Drop a jobsite frame"
                  description="Preview uploaded images, run YOLO/demo inference, and inspect helmet/no-helmet boxes."
                  type="image"
                />
              )}
              {activeWorkflow === "video" && (
                <UploadWorkflow
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska"
                  endpoint="/api/detect/video"
                  state={videoState}
                  setState={setVideoState}
                  title="Scan a patrol clip"
                  description="Upload a video file and receive clip-level violation summaries with overlay labels."
                  type="video"
                />
              )}
              {activeWorkflow === "stream" && (
                <section className="grid gap-5 xl:grid-cols-[1fr_0.9fr]">
                  <div className="rounded-[1.6rem] border border-white/10 bg-black/30 p-4">
                    <div className="relative aspect-video overflow-hidden rounded-[1.25rem] border border-cyan-300/20 bg-slate-950">
                      <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
                      {!cameraActive && (
                        <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle,rgba(49,247,255,0.12),transparent_55%)] text-center">
                          <div>
                            <div className="mx-auto mb-3 h-16 w-16 rounded-2xl border border-cyan-200/40 bg-cyan-300/10 shadow-[0_0_35px_rgba(49,247,255,0.25)]" />
                            <p className="text-sm font-bold text-slate-300">Start browser camera for live snapshots</p>
                          </div>
                        </div>
                      )}
                      <BoundingBoxes detections={streamResult?.detections ?? []} />
                    </div>
                    <canvas ref={canvasRef} className="hidden" />
                    <div className="mt-4 flex flex-wrap gap-3">
                      <ActionButton onClick={cameraActive ? stopCamera : startCamera}>{cameraActive ? "Stop camera" : "Start camera"}</ActionButton>
                      <ActionButton onClick={detectCamera} disabled={!cameraActive || streamLoading} variant="primary">
                        {streamLoading ? "Analyzing..." : "Detect snapshot"}
                      </ActionButton>
                    </div>
                  </div>

                  <div className="rounded-[1.6rem] border border-white/10 bg-white/[0.04] p-4">
                    <p className="text-xs font-black uppercase tracking-[0.25em] text-fuchsia-200">RTSP command deck</p>
                    <h2 className="mt-2 text-2xl font-black tracking-tight text-white">Live stream check</h2>
                    <p className="mt-2 text-sm leading-6 text-slate-300">
                      Submit an RTSP/HTTP stream URL. Demo mode validates the request and returns synthetic alerts; configured YOLO mode hands the source to your runner.
                    </p>
                    <form className="mt-5 space-y-3" onSubmit={detectRtsp}>
                      <input
                        value={rtspUrl}
                        onChange={(event) => setRtspUrl(event.target.value)}
                        placeholder="rtsp://camera.local:554/live"
                        className="w-full rounded-2xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-white outline-none ring-cyan-300/0 transition placeholder:text-slate-500 focus:border-cyan-200/60 focus:ring-4 focus:ring-cyan-300/10"
                      />
                      <ActionButton disabled={streamLoading || !rtspUrl.trim()} variant="primary" type="submit">
                        {streamLoading ? "Syncing stream..." : "Analyze RTSP"}
                      </ActionButton>
                    </form>
                    {streamResult?.stream && (
                      <div className="mt-4 rounded-2xl border border-lime-300/20 bg-lime-300/10 p-4 text-sm text-lime-100">
                        <strong className="block uppercase tracking-[0.2em]">{streamResult.stream.status}</strong>
                        <span className="mt-1 block text-lime-100/80">{streamResult.stream.message}</span>
                      </div>
                    )}
                    {streamError && <ErrorBanner message={streamError} />}
                  </div>
                </section>
              )}
            </div>
          </section>

          <ResultsPanel result={currentResult} loading={activeWorkflow === "stream" ? streamLoading : activeWorkflow === "image" ? imageState.loading : videoState.loading} />
        </div>
      </section>
    </main>
  );
}

function UploadWorkflow({ accept, endpoint, state, setState, title, description, type }: {
  accept: string;
  endpoint: string;
  state: UploadState;
  setState: Dispatch<SetStateAction<UploadState>>;
  title: string;
  description: string;
  type: "image" | "video";
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const setFile = useCallback((file: File | null) => {
    setState((previous) => {
      if (previous.previewUrl) {
        URL.revokeObjectURL(previous.previewUrl);
      }
      return {
        ...initialUploadState,
        file,
        previewUrl: file ? URL.createObjectURL(file) : ""
      };
    });
  }, [setState]);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setFile(event.dataTransfer.files.item(0));
  };

  const onSelect = (event: ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.item(0) ?? null);
  };

  const runDetection = async () => {
    if (!state.file) {
      return;
    }

    setState((previous) => ({ ...previous, loading: true, error: "", progress: 18 }));
    const interval = window.setInterval(() => {
      setState((previous) => ({ ...previous, progress: previous.loading ? Math.min(previous.progress + 13, 86) : previous.progress }));
    }, 260);

    try {
      const formData = new FormData();
      formData.append("file", state.file);
      const response = await fetch(endpoint, { method: "POST", body: formData });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "Detection failed.");
      }

      setState((previous) => ({ ...previous, loading: false, result: payload, progress: 100 }));
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false, error: error instanceof Error ? error.message : "Detection failed.", progress: 0 }));
    } finally {
      window.clearInterval(interval);
    }
  };

  return (
    <section className="grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
      <div
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
        className="rounded-[1.6rem] border border-dashed border-cyan-200/35 bg-cyan-300/[0.04] p-5 transition hover:bg-cyan-300/[0.07]"
      >
        <input ref={inputRef} type="file" accept={accept} onChange={onSelect} className="hidden" />
        <p className="text-xs font-black uppercase tracking-[0.25em] text-cyan-100">Upload bay</p>
        <h2 className="mt-3 text-3xl font-black tracking-tight text-white">{title}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-300">{description}</p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-6 w-full rounded-2xl border border-white/15 bg-white/10 px-4 py-5 text-left transition hover:border-cyan-200/60 hover:bg-white/15"
        >
          <span className="block text-lg font-black text-white">Drag & drop or select file</span>
          <span className="mt-1 block text-sm text-slate-400">{state.file ? state.file.name : accept.replaceAll(",", " · ")}</span>
        </button>
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-fuchsia-400 to-lime-300 transition-all duration-300" style={{ width: `${state.progress}%` }} />
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          <ActionButton onClick={runDetection} disabled={!state.file || state.loading} variant="primary">
            {state.loading ? "Processing..." : "Run detection"}
          </ActionButton>
          <ActionButton onClick={() => setFile(null)} disabled={!state.file || state.loading}>Reset</ActionButton>
        </div>
        {state.error && <ErrorBanner message={state.error} />}
      </div>

      <div className="rounded-[1.6rem] border border-white/10 bg-black/30 p-4">
        <div className="relative aspect-video overflow-hidden rounded-[1.25rem] border border-white/10 bg-slate-950">
          {state.previewUrl ? (
            type === "image" ? (
              <div
                aria-label="Detection upload preview"
                className="h-full w-full bg-contain bg-center bg-no-repeat"
                role="img"
                style={{ backgroundImage: `url(${state.previewUrl})` }}
              />
            ) : (
              <video src={state.previewUrl} controls className="h-full w-full object-contain" />
            )
          ) : (
            <div className="grid h-full place-items-center bg-[linear-gradient(135deg,rgba(49,247,255,0.08),rgba(255,61,242,0.06))] text-center">
              <div>
                <div className="mx-auto h-20 w-20 rounded-[1.5rem] border border-white/15 bg-white/10 shadow-[0_0_40px_rgba(255,61,242,0.2)]" />
                <p className="mt-4 text-sm font-bold text-slate-300">Preview and detection boxes appear here</p>
              </div>
            </div>
          )}
          <BoundingBoxes detections={state.result?.detections ?? []} />
        </div>
      </div>
    </section>
  );
}

function ResultsPanel({ result, loading }: { result: DetectionResult | null; loading: boolean }) {
  const topDetections = useMemo(() => result?.detections.slice(0, 7) ?? [], [result]);

  return (
    <aside className="glass rounded-[2rem] p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.25em] text-lime-200">Detection feed</p>
          <h2 className="mt-2 text-2xl font-black text-white">Result telemetry</h2>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-black uppercase tracking-[0.16em] ${result?.demo ?? true ? "bg-amber-300/15 text-amber-100" : "bg-lime-300/15 text-lime-100"}`}>
          {result?.demo ?? true ? "Demo" : "YOLO"}
        </span>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <StatCard label="No helmet" value={result?.summary.violationCount ?? "--"} accent="text-fuchsia-200" />
        <StatCard label="Helmet" value={result?.summary.helmetCount ?? "--"} accent="text-lime-200" />
        <StatCard label="People" value={result?.summary.personCount ?? "--"} accent="text-cyan-200" />
        <StatCard label="Avg conf" value={result ? `${Math.round(result.summary.averageConfidence * 100)}%` : "--"} accent="text-violet-200" />
      </div>

      {loading && (
        <div className="mt-5 rounded-2xl border border-cyan-300/20 bg-cyan-300/10 p-4 text-sm font-bold text-cyan-100">
          Neural sweep in progress...
        </div>
      )}

      {result ? (
        <div className="mt-5 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-black/25 p-4">
            <p className="text-xs uppercase tracking-[0.2em] text-slate-400">Model</p>
            <p className="mt-1 font-black text-white">{result.model.name}</p>
            <p className="mt-1 text-xs text-slate-400">{new Date(result.processedAt).toLocaleString()} · {result.requestId.slice(0, 8)}</p>
          </div>

          <div className="space-y-2">
            {result.alerts.map((alert) => (
              <div key={alert} className="rounded-2xl border border-fuchsia-300/20 bg-fuchsia-300/10 p-3 text-sm font-bold text-fuchsia-50">
                {alert}
              </div>
            ))}
          </div>

          <div className="space-y-2">
            {topDetections.map((detection) => (
              <DetectionRow key={detection.id} detection={detection} />
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm leading-6 text-slate-300">
          Run any workflow to see violation counts, helmet counts, confidence, timestamps, labels, and alerts.
        </div>
      )}
    </aside>
  );
}

function BoundingBoxes({ detections }: { detections: Detection[] }) {
  return (
    <div className="pointer-events-none absolute inset-0">
      {detections.slice(0, 12).map((detection) => (
        <div
          key={detection.id}
          className={`absolute rounded-md border-2 ${detection.label === "no_helmet" ? "border-fuchsia-400 shadow-[0_0_22px_rgba(255,61,242,0.55)]" : detection.label === "helmet" ? "border-lime-300 shadow-[0_0_18px_rgba(198,255,61,0.35)]" : "border-cyan-300 shadow-[0_0_18px_rgba(49,247,255,0.3)]"}`}
          style={{
            left: `${detection.box.x * 100}%`,
            top: `${detection.box.y * 100}%`,
            width: `${detection.box.width * 100}%`,
            height: `${detection.box.height * 100}%`
          }}
        >
          <span className={`absolute -top-7 left-0 rounded-md px-2 py-1 text-[0.65rem] font-black uppercase tracking-wide ${detection.label === "no_helmet" ? "bg-fuchsia-500 text-white" : detection.label === "helmet" ? "bg-lime-300 text-slate-950" : "bg-cyan-300 text-slate-950"}`}>
            {labelText(detection.label)} {Math.round(detection.confidence * 100)}%
          </span>
        </div>
      ))}
    </div>
  );
}

function DetectionRow({ detection }: { detection: Detection }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-3">
      <div>
        <p className="font-black text-white">{labelText(detection.label)}</p>
        <p className="text-xs text-slate-400">{new Date(detection.timestamp).toLocaleTimeString()}</p>
      </div>
      <div className="text-right">
        <p className="font-black text-cyan-100">{Math.round(detection.confidence * 100)}%</p>
        <p className="text-xs uppercase tracking-[0.16em] text-slate-500">{detection.severity}</p>
      </div>
    </div>
  );
}

function HeroMetric({ label, value, tone }: { label: string; value: number | string; tone: "danger" | "safe" | "energy" }) {
  const toneClass = tone === "danger" ? "from-fuchsia-400/25" : tone === "safe" ? "from-lime-300/25" : "from-cyan-300/25";

  return (
    <div className={`rounded-3xl border border-white/10 bg-gradient-to-br ${toneClass} to-white/[0.04] p-4`}>
      <p className="text-2xl font-black text-white">{value}</p>
      <p className="mt-1 text-[0.65rem] font-black uppercase tracking-[0.18em] text-slate-300">{label}</p>
    </div>
  );
}

function StatCard({ label, value, accent }: { label: string; value: number | string; accent: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/25 p-4">
      <p className={`text-2xl font-black ${accent}`}>{value}</p>
      <p className="mt-1 text-[0.65rem] font-black uppercase tracking-[0.18em] text-slate-400">{label}</p>
    </div>
  );
}

function ActionButton({ children, disabled, onClick, variant = "ghost", type = "button" }: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  variant?: "ghost" | "primary";
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-2xl px-5 py-3 text-sm font-black uppercase tracking-[0.14em] transition disabled:cursor-not-allowed disabled:opacity-45 ${variant === "primary" ? "bg-gradient-to-r from-cyan-300 via-fuchsia-400 to-lime-300 text-slate-950 shadow-[0_0_30px_rgba(49,247,255,0.18)] hover:scale-[1.02]" : "border border-white/15 bg-white/10 text-white hover:border-white/30 hover:bg-white/15"}`}
    >
      {children}
    </button>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return <div className="mt-4 rounded-2xl border border-red-300/25 bg-red-400/10 p-3 text-sm font-bold text-red-100">{message}</div>;
}

async function postJson(url: string, body: unknown): Promise<DetectionResult> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload?.error?.message ?? "Detection failed.");
  }

  return payload;
}

function captureSnapshot(video: HTMLVideoElement | null, canvas: HTMLCanvasElement | null) {
  if (!video || !canvas || !video.videoWidth || !video.videoHeight) {
    throw new Error("Camera stream is not ready yet.");
  }

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not capture camera frame.");
  }
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL("image/png");
}

function labelText(label: DetectionLabel) {
  return label.replace("_", " ");
}
