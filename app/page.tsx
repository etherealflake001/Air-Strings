"use client";
import { useEffect, useRef, useState } from "react";
import type { HandLandmarker } from "@mediapipe/tasks-vision";

type P = { x: number; y: number };
type Str = { a: P; b: P; n: number; hit: number };
type Spark = P & { vx: number; vy: number; life: number; c: string };

const NOTES = ["C4","D4","E4","F4","G4","A4","B4","C5","D5","E5","F5","G5","A5","B5","C6"];
const freq = (i: number) => 261.63 * 2 ** ((Math.floor(i / 7) * 12 + [0,2,4,5,7,9,11][i % 7]) / 12);
const hue = (n: number) => `hsl(${(n * 47) % 360} 95% 70%)`;
const TIPS = [4, 8, 12, 16, 20];
const SONGS: Record<string, string> = {
  "Free play": "",
  "Twinkle Twinkle": "C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4",
  "Ode to Joy": "E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4 D4 D4",
  "Jingle Bells": "E4 E4 E4 E4 E4 E4 E4 G4 C4 D4 E4",
  "My own notes": "",
};

export default function Page() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const model = useRef<HandLandmarker | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const strings = useRef<Str[]>([]);
  const sparks = useRef<Spark[]>([]);
  const drafts = useRef(new Map<string, { a: P; b: P }>());
  const [mode, setMode] = useState<"draw" | "play">("draw");
  const [count, setCount] = useState(0);
  const [song, setSong] = useState("Free play");
  const [own, setOwn] = useState("C4 E4 G4 C5");
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<"idle" | "loading" | "on">("idle");
  const [error, setError] = useState("");

  const notes = (song === "My own notes" ? own : SONGS[song]).toUpperCase().split(/\s+/).filter(n => NOTES.includes(n));
  const next = notes.length ? NOTES.indexOf(notes[step % notes.length]) : -1;
  const missing = [...new Set(notes)].filter(n => !strings.current.some(s => NOTES[s.n] === n));
  const live = useRef({ mode, next }); live.current = { mode, next };

  function sound(n: number) {
    const ac = (audio.current ??= new AudioContext());
    void ac.resume();
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = "triangle"; o.frequency.value = freq(n);
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 1.2);
  }

  // size in canvas pixels; longer string, higher note
  function noteFor(a: P, b: P) {
    const c = canvas.current!;
    const len = Math.hypot((b.x - a.x) * c.width, (b.y - a.y) * c.height) / c.width;
    return Math.max(0, Math.min(14, Math.floor((len - 0.08) / 0.045)));
  }
  function save() {
    setCount(strings.current.length);
    try { localStorage.setItem("air-strings", JSON.stringify(strings.current)); } catch {}
  }
  function finish(key: string) {
    const d = drafts.current.get(key);
    drafts.current.delete(key);
    if (!d || Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) < 0.06) return;
    const n = noteFor(d.a, d.b);
    strings.current.push({ ...d, n, hit: performance.now() });
    sound(n); save();
  }
  function pluck(s: Str, at: P) {
    const now = performance.now();
    if (now - s.hit < 200) return;
    s.hit = now; sound(s.n);
    if (s.n === live.current.next) { live.current.next = -1; setStep(v => v + 1); }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      for (let i = 0; i < 14; i++) sparks.current.push({ ...at, vx: (Math.random() - 0.5) * 0.012, vy: (Math.random() - 0.7) * 0.012, life: 1, c: hue(s.n) });
  }
  // did a fingertip moving from q to p cross the string?
  function cross(q: P, p: P) {
    for (const s of strings.current) {
      const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
      const side = (r: P) => dx * (r.y - s.a.y) - dy * (r.x - s.a.x);
      const other = (r: P) => (p.x - q.x) * (r.y - q.y) - (p.y - q.y) * (r.x - q.x);
      if (side(q) * side(p) < 0 && other(s.a) * other(s.b) < 0) pluck(s, p);
    }
  }

  const fn = useRef({ cross, finish, noteFor });
  fn.current = { cross, finish, noteFor };

  useEffect(() => {
    try { strings.current = JSON.parse(localStorage.getItem("air-strings") || "[]"); strings.current.forEach(s => (s.hit = -1e9)); setCount(strings.current.length); } catch {}
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, last = -1;
    let tips: (P & { id: string })[] = [], prev = new Map<string, P>();
    const pinched = new Set<string>();
    const frame = () => {
      const c = canvas.current!, v = video.current!, g = c.getContext("2d")!, now = performance.now();
      const W = v.videoWidth || 1280, H = v.videoHeight || 720;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.parentElement!.style.aspectRatio = `${W}/${H}`; }
      if (model.current && v.currentTime !== last) {
        last = v.currentTime;
        const r = model.current.detectForVideo(v, now);
        const seen = new Set<string>();
        tips = [];
        r.landmarks.forEach((l, h) => {
          const hand = r.handedness[h][0].categoryName;
          seen.add(hand);
          const pt = (i: number) => ({ x: 1 - l[i].x, y: l[i].y });
          TIPS.forEach(i => tips.push({ ...pt(i), id: hand + i }));
          const d = (i: number, j: number) => Math.hypot((l[i].x - l[j].x) * W, (l[i].y - l[j].y) * H);
          const gap = d(4, 8) / d(0, 9);
          if (live.current.mode !== "draw") return;
          const mid = { x: (pt(4).x + pt(8).x) / 2, y: (pt(4).y + pt(8).y) / 2 };
          if (!pinched.has(hand) && gap < 0.3) { pinched.add(hand); drafts.current.set(hand, { a: mid, b: mid }); }
          else if (pinched.has(hand) && gap > 0.5) { pinched.delete(hand); fn.current.finish(hand); }
          else if (pinched.has(hand)) { const dr = drafts.current.get(hand); if (dr) dr.b = mid; }
        });
        for (const hand of [...pinched]) if (!seen.has(hand) || live.current.mode !== "draw") { pinched.delete(hand); drafts.current.delete(hand); }
        if (live.current.mode === "play") tips.forEach(p => { const q = prev.get(p.id); if (q) fn.current.cross(q, p); });
        prev = new Map(tips.map(p => [p.id, p]));
      }
      g.clearRect(0, 0, W, H);
      g.lineCap = "round"; g.font = `bold ${W * 0.022}px sans-serif`;
      const line = (a: P, b: P, n: number, wob: number, gold: boolean) => {
        g.strokeStyle = g.fillStyle = g.shadowColor = gold ? "#ffd45c" : hue(n);
        g.shadowBlur = gold ? 34 : 16; g.lineWidth = gold ? 9 : 5;
        const ax = a.x * W, ay = a.y * H, bx = b.x * W, by = b.y * H, len = Math.hypot(bx - ax, by - ay) || 1;
        g.beginPath(); g.moveTo(ax, ay);
        g.quadraticCurveTo((ax + bx) / 2 - (by - ay) / len * wob, (ay + by) / 2 + (bx - ax) / len * wob, bx, by); g.stroke();
        for (const [x, y] of [[ax, ay], [bx, by]]) { g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); }
        g.fillText(NOTES[n], ax, ay - 16);
      };
      strings.current.forEach(s => {
        const age = (now - s.hit) / 1000;
        line(s.a, s.b, s.n, reduce ? 0 : Math.sin(age * 55) * H * 0.05 * Math.exp(-age * 4), s.n === live.current.next);
      });
      drafts.current.forEach(d => line(d.a, d.b, fn.current.noteFor(d.a, d.b), 0, false));
      sparks.current = sparks.current.filter(s => (s.life -= 0.025) > 0);
      sparks.current.forEach(s => {
        s.x += s.vx; s.y += s.vy; s.vy += 0.0004;
        g.globalAlpha = s.life; g.fillStyle = s.c; g.beginPath(); g.arc(s.x * W, s.y * H, 7 * s.life, 0, 7); g.fill();
      });
      g.globalAlpha = 1;
      tips.forEach((p, i) => {
        g.fillStyle = g.shadowColor = hue(i);
        g.beginPath(); g.arc(p.x * W, p.y * H, 10 + (reduce ? 0 : Math.sin(now / 150 + i) * 2), 0, 7); g.fill();
      });
      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      (video.current?.srcObject as MediaStream | null)?.getTracks().forEach(t => t.stop());
      model.current?.close(); model.current = null;
    };
  }, []);

  async function start() {
    setStatus("loading"); setError("");
    audio.current ??= new AudioContext(); void audio.current.resume();
    try {
      const v = video.current!;
      v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 1280, height: 720 } });
      await v.play();
      const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
      const files = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
      model.current = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task" },
        runningMode: "VIDEO", numHands: 2,
      });
      setStatus("on");
    } catch {
      (video.current?.srcObject as MediaStream | null)?.getTracks().forEach(t => t.stop());
      setStatus("idle"); setError("Couldn't start. Allow camera access, check your internet, then try again.");
    }
  }

  // mouse and touch work too: drag to draw, or swipe to play
  const mouse = useRef<P | null>(null);
  const at = (e: React.PointerEvent): P => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const btn = (on: boolean) => `min-h-11 rounded-full border border-white/30 px-4 transition active:scale-90 ${on ? "bg-[#ffd45c] text-black" : ""}`;

  return (
    <main className="mx-auto max-w-4xl p-4">
      <h1 className="text-4xl font-extrabold">Air Strings</h1>
      <p className="mt-1 opacity-80" aria-live="polite">
        {mode === "draw" ? "Pinch thumb and index, stretch, then let go. Longer strings play higher notes." : "Sweep any finger across a string to play it."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btn(mode === "draw")} aria-pressed={mode === "draw"} onClick={() => setMode("draw")}>Draw strings</button>
        <button className={btn(mode === "play")} aria-pressed={mode === "play"} onClick={() => { drafts.current.clear(); setMode("play"); }}>Play</button>
        <button className={btn(false)} onClick={() => { strings.current.pop(); save(); }}>Undo</button>
        <button className={btn(false)} onClick={() => { strings.current = []; save(); }}>Clear</button>
        <select aria-label="Song" value={song} onChange={e => { setSong(e.target.value); setStep(0); }} className="min-h-11 rounded-full bg-white px-3 text-black">
          {Object.keys(SONGS).map(s => <option key={s}>{s}</option>)}
        </select>
      </div>
      {song === "My own notes" && (
        <input aria-label="Your notes" value={own} onChange={e => { setOwn(e.target.value); setStep(0); }} className="mt-3 w-full rounded-lg border border-white/30 bg-transparent p-3" />
      )}
      <div className="relative mt-3 aspect-video overflow-hidden rounded-2xl bg-black">
        <video ref={video} playsInline muted className="h-full w-full -scale-x-100" />
        <canvas ref={canvas} className="absolute inset-0 h-full w-full touch-none" aria-label="String area"
          onPointerDown={e => { const p = at(e); e.currentTarget.setPointerCapture(e.pointerId); mouse.current = p; if (mode === "draw") drafts.current.set("mouse", { a: p, b: p }); }}
          onPointerMove={e => { if (!mouse.current) return; const p = at(e); const d = drafts.current.get("mouse"); if (d) d.b = p; else if (mode === "play") cross(mouse.current, p); mouse.current = p; }}
          onPointerUp={() => { mouse.current = null; finish("mouse"); }}
          onPointerCancel={() => { mouse.current = null; drafts.current.delete("mouse"); }} />
        {status !== "on" && (
          <button onClick={start} disabled={status === "loading"} className="absolute bottom-3 right-3 min-h-11 rounded-full bg-[#d8a8ff] px-5 font-bold text-black">
            {status === "loading" ? "Starting camera…" : "Start camera"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-pink-300">{error}</p>}
      {notes.length > 0 && <p className="mt-3 text-lg">Next: {Array.from({ length: 6 }, (_, k) => notes[(step + k) % notes.length]).join("  ")}</p>}
      {missing.length > 0 && <p className="mt-1 text-[#ffd45c]">Draw these notes for this song: {missing.join(", ")}</p>}
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Your strings">
        {count === 0 ? <p className="opacity-70">No strings yet. Draw your first one.</p>
          : strings.current.map((s, i) => <button key={i} className={btn(s.n === next)} onClick={() => pluck(s, { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 })}>{NOTES[s.n]}</button>)}
      </div>
    </main>
  );
}
