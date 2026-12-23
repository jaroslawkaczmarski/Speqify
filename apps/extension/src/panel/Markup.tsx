import { useEffect, useRef, useState, type PointerEvent } from "react";

type Tool = "arrow" | "box" | "blur";
interface Mark {
  tool: Tool;
  /** Where the drag started and ended, in image pixels. */
  from: { x: number; y: number };
  to: { x: number; y: number };
}

const TOOLS: { id: Tool; label: string }[] = [
  { id: "arrow", label: "Arrow" },
  { id: "box", label: "Box" },
  { id: "blur", label: "Blur" },
];
const RED = "#DC2626";

function area({ from, to }: Mark) {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
  };
}

function draw(g: CanvasRenderingContext2D, mark: Mark, line: number) {
  const { from, to } = mark;
  const { x, y, w, h } = area(mark);
  g.strokeStyle = RED;
  g.fillStyle = RED;
  g.lineWidth = line;
  g.lineJoin = "round";
  switch (mark.tool) {
    case "box":
      g.strokeRect(x, y, w, h);
      return;
    case "arrow": {
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const head = line * 4;
      g.beginPath();
      g.moveTo(from.x, from.y);
      // Stop inside the head, so its point stays sharp.
      g.lineTo(to.x - Math.cos(angle) * head * 0.7, to.y - Math.sin(angle) * head * 0.7);
      g.stroke();
      g.beginPath();
      g.moveTo(to.x, to.y);
      for (const side of [-0.45, 0.45])
        g.lineTo(to.x - Math.cos(angle + side) * head, to.y - Math.sin(angle + side) * head);
      g.closePath();
      g.fill();
      return;
    }
    case "blur": {
      if (w < 1 || h < 1) return;
      // Blocks wider than a letter, so no text can be worked out from them.
      const block = Math.max(w / 8, h / 8, 16);
      const small = document.createElement("canvas");
      small.width = Math.max(1, Math.round(w / block));
      small.height = Math.max(1, Math.round(h / block));
      const s = small.getContext("2d")!;
      s.imageSmoothingQuality = "high";
      s.drawImage(g.canvas, x, y, w, h, 0, 0, small.width, small.height);
      g.imageSmoothingEnabled = false;
      g.drawImage(small, x, y, w, h);
      g.imageSmoothingEnabled = true;
      return;
    }
  }
}

/** Draw on the screenshot: point at something with an arrow or a box, or blur what shouldn't
 *  leave this computer. Saving replaces the screenshot, so what was blurred is gone. */
export function Markup({
  image,
  onSave,
  onCancel,
}: {
  image: string;
  onSave: (image: string) => void;
  onCancel: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<Tool>("arrow");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [current, setCurrent] = useState<Mark | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => setSource(img);
    img.src = image;
  }, [image]);

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g || !source) return;
    el.width = source.naturalWidth;
    el.height = source.naturalHeight;
    g.drawImage(source, 0, 0);
    const line = Math.max(3, Math.round(source.naturalWidth / 250));
    for (const mark of current ? [...marks, current] : marks) draw(g, mark, line);
  }, [source, marks, current]);

  const at = (e: PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
    return {
      x: clamp(((e.clientX - r.left) / r.width) * el.width, el.width),
      y: clamp(((e.clientY - r.top) / r.height) * el.height, el.height),
    };
  };
  const finish = () => {
    if (!current) return;
    const { w, h } = area(current);
    // A click without a drag draws nothing.
    if (Math.max(w, h) > 5) setMarks((m) => [...m, current]);
    setCurrent(null);
  };

  return (
    <div>
      <div
        role="group"
        aria-label="Drawing tool"
        style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}
      >
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tool === t.id}
            className={`sp-btn sp-btn-sm ${tool === t.id ? "sp-btn-primary" : "sp-btn-secondary"}`}
            onClick={() => setTool(t.id)}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          className="sp-btn sp-btn-secondary sp-btn-sm"
          disabled={!marks.length}
          onClick={() => setMarks((m) => m.slice(0, -1))}
        >
          Undo
        </button>
      </div>
      <canvas
        ref={canvas}
        role="img"
        aria-label="The screenshot. Drag on it to draw."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = at(e);
          setCurrent({ tool, from: p, to: p });
        }}
        onPointerMove={(e) => {
          if (current) setCurrent({ ...current, to: at(e) });
        }}
        onPointerUp={finish}
        onPointerCancel={() => setCurrent(null)}
        style={{
          display: "block",
          margin: "0 auto",
          maxWidth: "100%",
          maxHeight: "62vh", // leaves room for the buttons in a wide, low panel
          borderRadius: 12,
          background: "#000",
          cursor: "crosshair",
          touchAction: "none",
        }}
      />
      <div style={{ display: "flex", gap: 10, marginTop: 10, justifyContent: "flex-end" }}>
        <button type="button" className="sp-btn sp-btn-secondary sp-btn-sm" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="sp-btn sp-btn-primary sp-btn-sm"
          disabled={!marks.length}
          onClick={() => onSave(canvas.current!.toDataURL("image/jpeg", 0.9))}
        >
          Save
        </button>
      </div>
    </div>
  );
}
