import { useEffect, useRef } from "react";
import type { PreviewNote } from "../types";

type Props = {
  notes: PreviewNote[];
  duration: number;
};

const PAD_X = 14;
const PAD_Y = 16;

export default function PianoRoll({ notes, duration }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const width = parent.clientWidth;
    const height = 260;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = "#1c1a17";
    ctx.fillRect(0, 0, width, height);

    if (!notes.length || duration <= 0) {
      ctx.fillStyle = "#8c8880";
      ctx.font = "13px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Keine Noten erkannt", PAD_X, height / 2);
      return;
    }

    let low = Infinity;
    let high = -Infinity;
    for (const note of notes) {
      low = Math.min(low, note.p);
      high = Math.max(high, note.p);
    }
    low -= 2;
    high += 2;
    const rows = Math.max(6, high - low);
    const rowHeight = (height - PAD_Y * 2) / rows;
    const scaleX = (width - PAD_X * 2) / duration;

    // octave guides
    for (let pitch = Math.ceil(low); pitch <= high; pitch++) {
      if (pitch % 12 !== 0) continue;
      const y = PAD_Y + (high - pitch) * rowHeight;
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.beginPath();
      ctx.moveTo(PAD_X, y + rowHeight / 2);
      ctx.lineTo(width - PAD_X, y + rowHeight / 2);
      ctx.stroke();
    }

    // second grid
    for (let second = 0; second <= duration; second++) {
      const x = PAD_X + second * scaleX;
      ctx.strokeStyle = second % 5 === 0 ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.04)";
      ctx.beginPath();
      ctx.moveTo(x, PAD_Y);
      ctx.lineTo(x, height - PAD_Y);
      ctx.stroke();
    }

    for (const note of notes) {
      const x = PAD_X + note.s * scaleX;
      const w = Math.max(3, note.d * scaleX - 1.2);
      const y = PAD_Y + (high - note.p) * rowHeight;
      const hue = 8 + ((note.p % 12) / 12) * 26;
      ctx.fillStyle = `hsl(${hue}, 62%, 58%)`;
      ctx.beginPath();
      const radius = Math.min(4, w / 2, rowHeight / 2);
      const h = Math.max(3, rowHeight - 1.4);
      ctx.roundRect(x, y + (rowHeight - h) / 2, w, h, radius);
      ctx.fill();
    }
  }, [notes, duration]);

  return (
    <div className="roll">
      <canvas ref={canvasRef} />
    </div>
  );
}
