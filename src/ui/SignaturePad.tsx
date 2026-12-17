import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useReducer,
  useRef,
} from 'react';

/**
 * The signature canvas for on-site agreement signing: pointer capture
 * (touch, mouse and pen unified; pen pressure drives stroke width),
 * device-resolution export, and per-stroke undo/redo/clear.
 *
 * This mirrors the shared hub-ui pad's handle and behaviour. The app
 * stays on the published hub-ui until the next package release carries
 * the shared signing surface; swapping this file for that component is
 * then a mechanical change, because the props and handle already match.
 */

interface StrokePoint {
  x: number;
  y: number;
  p: number;
}

interface Stroke {
  pen: boolean;
  pts: StrokePoint[];
}

interface SignatureState {
  strokes: Stroke[];
  redo: Stroke[];
}

type SignatureAction =
  | { type: 'commit'; stroke: Stroke }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'clear' };

const initialState: SignatureState = { strokes: [], redo: [] };

function strokeWidth(pen: boolean, pressure: number): number {
  return pen ? 1.1 + pressure * 2.5 : 2.2;
}

function signatureReducer(state: SignatureState, action: SignatureAction): SignatureState {
  switch (action.type) {
    case 'commit':
      return { strokes: [...state.strokes, action.stroke], redo: [] };
    case 'undo': {
      if (state.strokes.length === 0) return state;
      return {
        strokes: state.strokes.slice(0, -1),
        redo: [...state.redo, state.strokes[state.strokes.length - 1] as Stroke],
      };
    }
    case 'redo': {
      if (state.redo.length === 0) return state;
      return {
        strokes: [...state.strokes, state.redo[state.redo.length - 1] as Stroke],
        redo: state.redo.slice(0, -1),
      };
    }
    case 'clear':
      return initialState;
  }
}

export interface SignaturePadHandle {
  toDataURL: () => string;
  isEmpty: () => boolean;
  clear: () => void;
}

export interface SignaturePadLabels {
  heading: string;
  hint: string;
  aria: string;
  undo: string;
  redo: string;
  clear: string;
}

const INK = '#1e293b';
const PAD_CSS_HEIGHT = 200;

export const SignaturePad = forwardRef<
  SignaturePadHandle,
  { labels: SignaturePadLabels; disabled?: boolean; onMarkChange?: (hasMark: boolean) => void }
>(function SignaturePad({ labels, disabled = false, onMarkChange }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const curRef = useRef<Stroke | null>(null);
  const [state, dispatch] = useReducer(signatureReducer, initialState);
  const hasMark = state.strokes.length > 0;

  const drawStroke = useCallback((ctx: CanvasRenderingContext2D, stroke: Stroke) => {
    const pts = stroke.pts;
    if (pts.length === 0) return;
    if (pts.length < 2) {
      ctx.beginPath();
      ctx.arc(pts[0]!.x, pts[0]!.y, strokeWidth(stroke.pen, pts[0]!.p) / 2, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
      return;
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = INK;
    // Smooth through the midpoints in one continuous path; drawing only to
    // each midpoint would leave gaps wherever the pointer samples sparsely.
    ctx.beginPath();
    ctx.lineWidth = strokeWidth(stroke.pen, pts[0]!.p);
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    const last = pts[pts.length - 1]!;
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    for (const stroke of state.strokes) drawStroke(ctx, stroke);
    if (curRef.current) drawStroke(ctx, curRef.current);
  }, [state.strokes, drawStroke]);

  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }, [redraw]);

  useEffect(() => {
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
    // Mount-only sizing; redraws own the rest.
  }, []);

  useEffect(() => {
    redraw();
  }, [redraw]);

  useEffect(() => {
    onMarkChange?.(hasMark);
  }, [hasMark, onMarkChange]);

  const pointFrom = useCallback((event: PointerEvent | React.PointerEvent): StrokePoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      p: event.pressure > 0 ? event.pressure : 0.5,
    };
  }, []);

  const endStroke = useCallback(() => {
    const current = curRef.current;
    if (!current) return;
    curRef.current = null;
    dispatch({ type: 'commit', stroke: current });
  }, []);

  useImperativeHandle(
    ref,
    (): SignaturePadHandle => ({
      toDataURL: () => (hasMark && canvasRef.current ? canvasRef.current.toDataURL('image/png') : ''),
      isEmpty: () => !hasMark,
      clear: () => {
        curRef.current = null;
        dispatch({ type: 'clear' });
      },
    }),
    [hasMark],
  );

  const toolClass =
    'inline-flex h-11 items-center gap-1.5 rounded-lg border border-ih-border-strong bg-ih-bg-card px-3.5 text-[13px] font-semibold text-ih-fg-2 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div>
      <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.09em] text-ih-fg-3">{labels.heading}</p>
      <div className="relative overflow-hidden rounded-xl border-2 border-ih-border-strong" style={{ touchAction: 'none', backgroundColor: '#ffffff' }}>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={labels.aria}
          className="block w-full cursor-crosshair"
          style={{ height: PAD_CSS_HEIGHT, touchAction: 'none' }}
          onPointerDown={(event) => {
            if (disabled) return;
            event.preventDefault();
            canvasRef.current?.setPointerCapture(event.pointerId);
            curRef.current = { pen: event.pointerType === 'pen', pts: [pointFrom(event)] };
            redraw();
          }}
          onPointerMove={(event) => {
            if (!curRef.current) return;
            event.preventDefault();
            const native = event.nativeEvent;
            const events = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [native];
            for (const entry of events) curRef.current.pts.push(pointFrom(entry));
            redraw();
          }}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onPointerLeave={(event) => {
            if (!curRef.current) return;
            curRef.current.pts.push(pointFrom(event));
            endStroke();
          }}
        />
        <div className="pointer-events-none absolute bottom-12 left-6 right-6 border-b-2 border-dotted border-ih-fg-4/60" />
        {!hasMark && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-[15px] italic text-ih-fg-4/70">
            {labels.hint}
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" className={toolClass} disabled={disabled || state.strokes.length === 0} onClick={() => dispatch({ type: 'undo' })}>
          {labels.undo}
        </button>
        <button type="button" className={toolClass} disabled={disabled || state.redo.length === 0} onClick={() => dispatch({ type: 'redo' })}>
          {labels.redo}
        </button>
        <button type="button" className={toolClass} disabled={disabled || state.strokes.length === 0} onClick={() => dispatch({ type: 'clear' })}>
          {labels.clear}
        </button>
      </div>
    </div>
  );
});
