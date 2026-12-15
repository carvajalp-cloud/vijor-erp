"use client";

import { Button } from "@vijor/ui";
import { useEffect, useRef } from "react";

import { t } from "@/lib/t";

/** O4: the customer signs with a finger; every stroke end reports the PNG (null when cleared). */
export function SignaturePad({ disabled, onChange }: { disabled?: boolean; onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const inked = useRef(false);

  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
  }, []);

  function point(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height];
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ref.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const [x, y] = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const [x, y] = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    inked.current = true;
  }

  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    if (inked.current) onChange(ref.current!.toDataURL("image/png"));
  }

  function clear() {
    const c = ref.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    inked.current = false;
    onChange(null);
  }

  return (
    <div className="space-y-2">
      <canvas
        ref={ref}
        width={600}
        height={220}
        aria-label={t.visit.signTitle}
        className="h-44 w-full touch-none rounded-lg border-2 border-dashed border-line bg-white"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
      />
      <Button type="button" variant="secondary" size="md" className="w-full" disabled={disabled} onClick={clear}>
        {t.visit.signClear}
      </Button>
    </div>
  );
}
