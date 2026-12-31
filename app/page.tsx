"use client";
import { useEffect, useRef, useState } from "react";
import type { HandLandmarker } from "@mediapipe/tasks-vision";

type P = { x: number; y: number };
type Str = { a: P; b: P; n: number; hit: number };

// low to high
const NOTES = ["C#5","D#5","E5","G#5","A5","C#6","D#6","E6"];
const FREQ = [554.37,622.25,659.25,830.61,880,1108.73,1244.51,1318.51];
const COLOR = (n: number) => (n < 3 || n === 3 ? "#d8a8ff" : "#8ff3ff");
const TIPS = [4, 8, 12, 16, 20];

export default function Page() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const [msg, setMsg] = useState("Starting camera…");
  const [sound, setSound] = useState(false);

  useEffect(() => {
    const v = video.current!, c = canvas.current!, g = c.getContext("2d")!;
    let strings: Str[] = [], model: HandLandmarker | null = null, raf = 0, last = -1, done = false;
    let tips: (P & { id: string })[] = [], prev = new Map<string, P>();
    const pinch = new Map<string, { a: P; b: P; since: number }>();
    try { strings = JSON.parse(localStorage.getItem("air-strings-2") || "[]"); strings.forEach(s => (s.hit = 0)); } catch {}

    const unlock = () => { audio.current ??= new AudioContext(); void audio.current.resume().then(() => setSound(true)); };
    addEventListener("pointerdown", unlock); addEventListener("keydown", unlock);
    unlock();

    const play = (n: number) => {
      const ac = audio.current!;
      const t = ac.currentTime, o = ac.createOscillator(), gain = ac.createGain();
      o.type = "triangle"; o.frequency.value = FREQ[n];
      gain.gain.setValueAtTime(0.25, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
      o.connect(gain).connect(ac.destination); o.start(t); o.stop(t + 1.2);
    };
    const px = (p: P) => ({ x: p.x * c.width, y: p.y * c.height });
    const length = (a: P, b: P) => Math.hypot(px(b).x - px(a).x, px(b).y - px(a).y) / c.width;
    const noteFor = (a: P, b: P) => Math.max(0, Math.min(7, Math.floor((length(a, b) - 0.08) / 0.07)));
    const near = (p: P, s: Str) => {
      const q = px(p), a = px(s.a), b = px(s.b), dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy) < c.width * 0.03;
    };
    const release = (d: { a: P; b: P }) => {
      if (length(d.a, d.b) >= 0.08) { const n = noteFor(d.a, d.b); strings.push({ ...d, n, hit: performance.now() }); play(n); }
      else { const i = strings.findIndex(s => near(d.a, s)); if (i >= 0) strings.splice(i, 1); } // small pinch erases
      try { localStorage.setItem("air-strings-2", JSON.stringify(strings)); } catch {}
    };
    const cross = (q: P, p: P) => {
      for (const s of strings) {
        const side = (r: P) => (s.b.x - s.a.x) * (r.y - s.a.y) - (s.b.y - s.a.y) * (r.x - s.a.x);
        const other = (r: P) => (p.x - q.x) * (r.y - q.y) - (p.y - q.y) * (r.x - q.x);
        const now = performance.now();
        if (side(q) * side(p) < 0 && other(s.a) * other(s.b) < 0 && now - s.hit > 250) { s.hit = now; play(s.n); }
      }
    };
    const line = (a: P, b: P, n: number) => {
      const s = px(a), e = px(b);
      g.strokeStyle = g.fillStyle = COLOR(n); g.lineWidth = 5;
      g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(e.x, e.y); g.stroke();
      for (const p of [s, e]) { g.beginPath(); g.arc(p.x, p.y, 8, 0, 7); g.fill(); }
      g.fillText(NOTES[n], s.x, s.y - 16);
    };
    const frame = () => {
      const now = performance.now(), W = v.videoWidth || 1280, H = v.videoHeight || 720;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.parentElement!.style.aspectRatio = `${W}/${H}`; }
      if (model && v.currentTime !== last) {
        last = v.currentTime;
        const r = model.detectForVideo(v, now), seen = new Set<string>(), moved = new Map<string, P>();
        tips = [];
        r.landmarks.forEach((l, h) => {
          const hand = r.handedness[h][0].categoryName; seen.add(hand);
          const pt = (i: number) => ({ x: 1 - l[i].x, y: l[i].y });
          const d = (i: number, j: number) => Math.hypot((l[i].x - l[j].x) * W, (l[i].y - l[j].y) * H);
          const gap = d(4, 8) / d(0, 9), mid = { x: (pt(4).x + pt(8).x) / 2, y: (pt(4).y + pt(8).y) / 2 };
          const held = pinch.get(hand);
          if (!held && gap < 0.25) pinch.set(hand, { a: mid, b: mid, since: now });
          else if (held && gap > 0.5) { if (now - held.since > 250) release(held); pinch.delete(hand); }
          else if (held) held.b = mid;
          TIPS.forEach(i => {
            const id = hand + i, p = pt(i);
            tips.push({ ...p, id });
            if (pinch.has(hand)) return; // a pinching hand draws, it doesn't play
            const q = prev.get(id); if (q) cross(q, p);
            moved.set(id, p);
          });
        });
        for (const hand of pinch.keys()) if (!seen.has(hand)) pinch.delete(hand);
        prev = moved;
      }
      g.clearRect(0, 0, W, H); g.font = `bold ${W * 0.022}px sans-serif`;
      strings.forEach(s => line(s.a, s.b, s.n));
      pinch.forEach(d => { if (now - d.since > 250) line(d.a, d.b, noteFor(d.a, d.b)); });
      g.fillStyle = "#ff6fa8";
      tips.forEach(p => { g.beginPath(); g.arc(p.x * W, p.y * H, 9, 0, 7); g.fill(); });
      raf = requestAnimationFrame(frame);
    };
    frame();

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 1280, height: 720 } });
        if (done) return stream.getTracks().forEach(t => t.stop());
        v.srcObject = stream; await v.play();
        const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
        const m = await HandLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task" },
          runningMode: "VIDEO", numHands: 2,
        });
        if (done) return m.close();
        model = m; setMsg("");
      } catch { if (!done) setMsg("Camera didn't start. Allow camera access, check your internet, then refresh."); }
    })();

    return () => {
      done = true; cancelAnimationFrame(raf); model?.close();
      (v.srcObject as MediaStream | null)?.getTracks().forEach(t => t.stop());
      removeEventListener("pointerdown", unlock); removeEventListener("keydown", unlock);
    };
  }, []);

  return (
    <main className="mx-auto max-w-4xl p-4">
      <h1 className="text-3xl font-extrabold">Air Strings</h1>
      <p className="mt-1 opacity-80">Pinch and stretch to draw. Open your fingers, then sweep across a string to play. A quick small pinch on a string erases it.</p>
      <p role="status" className="mt-1 text-[#ffd45c]">{msg} {sound ? "" : "Click or tap once for sound."}</p>
      <div className="relative mt-3 aspect-video overflow-hidden rounded-2xl bg-black">
        <video ref={video} playsInline muted className="h-full w-full -scale-x-100" />
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-label="Your strings" />
      </div>
    </main>
  );
}
