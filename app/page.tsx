"use client";
import { useEffect, useRef, useState } from "react";
import type { HandLandmarker } from "@mediapipe/tasks-vision";

const NOTES = ["C4","D4","E4","F4","G4","A4","B4","C5"];
const FREQ = [261.63,293.66,329.63,349.23,392,440,493.88,523.25];
const STRINGS = NOTES.map((n, i) => ({
  x1: i < 4 ? 0.05 : 0.6, x2: i < 4 ? 0.4 : 0.95,
  y: 0.78 - (i % 4) * 0.16, color: i < 4 ? "#8ff3ff" : "#d8a8ff",
}));
const SONGS: Record<string, string> = {
  "Free play": "",
  "Twinkle Twinkle": "C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4 G4 G4 F4 F4 E4 E4 D4 G4 G4 F4 F4 E4 E4 D4 C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4",
  "Ode to Joy": "E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4 D4 D4 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4 C4 C4",
  "Jingle Bells": "E4 E4 E4 E4 E4 E4 E4 G4 C4 D4 E4 F4 F4 F4 F4 F4 E4 E4 E4 E4 D4 D4 E4 D4 G4",
  "My own notes": "",
};

export default function Page() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const hit = useRef<number[]>(Array(8).fill(-1e9));
  const raf = useRef(0);
  const model = useRef<HandLandmarker | null>(null);
  const [song, setSong] = useState("Twinkle Twinkle");
  const [own, setOwn] = useState("C4 E4 G4 C5");
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<"idle"|"loading"|"on">("idle");
  const [error, setError] = useState("");

  const notes = (song === "My own notes" ? own : SONGS[song]).toUpperCase().split(/\s+/).filter(n => NOTES.includes(n));
  const next = notes.length ? NOTES.indexOf(notes[step % notes.length]) : -1;
  const nextRef = useRef(next); nextRef.current = next;

  function pluck(i: number) {
    const ac = (audio.current ??= new AudioContext());
    void ac.resume();
    const t = ac.currentTime;
    [1, 2].forEach(h => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = h === 1 ? "triangle" : "sine";
      o.frequency.value = FREQ[i] * h;
      g.gain.setValueAtTime(0.35 / (h * h), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.4 / h);
      o.connect(g).connect(ac.destination);
      o.start(t); o.stop(t + 1.5);
    });
    hit.current[i] = performance.now();
    if (i === nextRef.current) { nextRef.current = -1; setStep(s => s + 1); }
  }
  const pluckRef = useRef(pluck); pluckRef.current = pluck;

  function stop() {
    cancelAnimationFrame(raf.current);
    (video.current?.srcObject as MediaStream | null)?.getTracks().forEach(t => t.stop());
    model.current?.close(); model.current = null;
  }
  useEffect(() => stop, []);

  async function start() {
    setStatus("loading"); setError("");
    audio.current ??= new AudioContext();
    void audio.current.resume();
    try {
      const v = video.current!, c = canvas.current!;
      v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 1280, height: 720 } });
      await v.play();
      const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
      const files = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
      model.current = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task" },
        runningMode: "VIDEO", numHands: 2,
      });
      setStatus("on");
      const g = c.getContext("2d")!;
      let prev: { x: number; y: number }[] = [], last = -1, tips: { x: number; y: number }[] = [];
      const frame = () => {
        const now = performance.now(), W = v.videoWidth, H = v.videoHeight;
        if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.parentElement!.style.aspectRatio = `${W}/${H}`; }
        if (v.currentTime !== last && model.current) {
          last = v.currentTime;
          // index fingertip of each hand, mirrored, sorted left to right
          tips = model.current.detectForVideo(v, now).landmarks.map(l => ({ x: 1 - l[8].x, y: l[8].y })).sort((a, b) => a.x - b.x);
          tips.forEach(p => {
            const q = prev.find(o => Math.hypot(o.x - p.x, o.y - p.y) < 0.3);
            if (q) STRINGS.forEach((s, i) => {
              if (p.x >= s.x1 && p.x <= s.x2 && (q.y < s.y) !== (p.y < s.y) && now - hit.current[i] > 180) pluckRef.current(i);
            });
          });
          prev = tips;
        }
        g.clearRect(0, 0, W, H);
        STRINGS.forEach((s, i) => {
          const age = (now - hit.current[i]) / 1000, isNext = i === nextRef.current;
          const wob = Math.sin(age * 60) * 0.025 * H * Math.exp(-age * 4);
          g.strokeStyle = g.fillStyle = isNext ? "#ffd45c" : s.color;
          g.shadowColor = g.strokeStyle as string; g.shadowBlur = isNext ? 30 : 14;
          g.lineWidth = isNext ? 8 : 4;
          g.beginPath(); g.moveTo(s.x1 * W, s.y * H);
          g.quadraticCurveTo((s.x1 + s.x2) / 2 * W, s.y * H + wob * 2, s.x2 * W, s.y * H); g.stroke();
          for (const x of [s.x1, s.x2]) { g.beginPath(); g.arc(x * W, s.y * H, 8, 0, 7); g.fill(); }
          g.font = `${Math.max(16, W * 0.022)}px sans-serif`;
          g.fillText(NOTES[i], s.x1 * W, s.y * H - 14);
        });
        g.fillStyle = g.shadowColor = "#ff6fa8";
        tips.forEach(p => { g.beginPath(); g.arc(p.x * W, p.y * H, 12, 0, 7); g.fill(); });
        raf.current = requestAnimationFrame(frame);
      };
      frame();
    } catch {
      stop(); setStatus("idle");
      setError("Couldn't start. Allow camera access, check your internet, then try again.");
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-4">
      <h1 className="text-4xl font-extrabold">Air Strings</h1>
      <p className="mt-1 opacity-75">Flick your index finger through the gold string to play the song.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {Object.keys(SONGS).map(s => (
          <button key={s} onClick={() => { setSong(s); setStep(0); }} aria-pressed={s === song}
            className={`rounded-full border border-white/25 px-4 py-2 ${s === song ? "bg-[#ffd45c] text-black" : ""}`}>{s}</button>
        ))}
      </div>
      {song === "My own notes" && (
        <input value={own} onChange={e => { setOwn(e.target.value); setStep(0); }} aria-label="Your notes"
          placeholder="C4 D4 E4 F4 G4 A4 B4 C5" className="mt-3 w-full rounded-lg border border-white/25 bg-transparent p-3" />
      )}
      <div className="relative mt-4 aspect-video overflow-hidden rounded-2xl bg-black">
        <video ref={video} playsInline muted className="h-full w-full -scale-x-100" />
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
        {status !== "on" && (
          <button onClick={start} disabled={status === "loading"} className="absolute inset-0 m-auto h-14 w-52 rounded-full bg-[#d8a8ff] font-bold text-black">
            {status === "loading" ? "Starting camera…" : "Start camera"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-pink-300">{error}</p>}
      {notes.length > 0 && (
        <p className="mt-3 text-lg">Next: {Array.from({ length: 6 }, (_, k) => notes[(step + k) % notes.length]).join("  ")}
          <button onClick={() => setStep(0)} className="ml-4 underline">Restart song</button></p>
      )}
      <div className="mt-4 grid grid-cols-8 gap-1">
        {NOTES.map((n, i) => (
          <button key={n} onClick={() => pluck(i)} className={`rounded-lg py-3 ${i === next ? "bg-[#ffd45c] text-black" : "bg-white/10"}`}>{n}</button>
        ))}
      </div>
    </main>
  );
}
