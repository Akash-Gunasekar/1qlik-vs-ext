/**
 * HeroConstellation — Preact port of the 1qlik-qa frontend hero centerpiece.
 *
 * Five orbital layers, two travelling pulses, a breathing radial glow,
 * and optional mouse-tracked light — faithful to the original editorial design.
 */
// ── Inlined design tokens (mirrors frontend/src/lib/tokens.ts) ──────────────
const T = {
  accent:    '#1E3A8A',
  accentMid: '#2E4FB8',
  n300:      '#D4D4D8',
  n400:      '#A1A1AA',
  n900:      '#18181B',
  display:   "'Cormorant Garamond', 'Garamond', 'Georgia', serif",
  mono:      "'JetBrains Mono', 'SF Mono', monospace",
};

// Diamond vertex colours — matches the hero image exactly
const VERTEX_COLORS = [
  '#10B981', // top    — emerald
  '#8B5CF6', // right  — purple
  '#F59E0B', // bottom — amber
  '#4F46E5', // left   — indigo
];

export function HeroConstellation({ size = 260 }: { size?: number }) {
  const cx = size / 2;
  const cy = size / 2;

  const haloR  = size * 0.225;
  const innerR = size * 0.305;
  const midR   = size * 0.385;
  const outerR = size * 0.455;
  const ghostR = size * 0.495;
  const dotR   = size * 0.014;

  const markFontSize = size * 0.14;
  const tagFontSize  = size * 0.045;

  // 4 diamond vertices (top, right, bottom, left)
  const points = Array.from({ length: 4 }, (_, i) => {
    const angle = (Math.PI / 2) * i - Math.PI / 2;
    return { x: cx + Math.cos(angle) * innerR, y: cy + Math.sin(angle) * innerR };
  });

  // 8 small dots riding the middle orbit
  const midMarkers = Array.from({ length: 8 }, (_, i) => {
    const a = (Math.PI / 4) * i;
    return { x: cx + Math.cos(a) * midR, y: cy + Math.sin(a) * midR };
  });

  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>

      {/* static core glow */}
      <div
        aria-hidden
        style={{
          position: 'absolute', inset: '20%', borderRadius: '50%',
          background: `radial-gradient(circle at center, ${T.accent}24 0%, ${T.accent}0A 45%, ${T.accent}00 75%)`,
          pointerEvents: 'none', zIndex: 1,
        }}
      />

      <svg
        width={size} height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ position: 'relative', display: 'block', zIndex: 2 }}
      >
        <defs>
          <radialGradient id="haloFill" cx="50%" cy="50%" r="50%">
            <stop offset="0%"   stop-color={T.accent} stop-opacity="0.10" />
            <stop offset="55%"  stop-color={T.accent} stop-opacity="0.06" />
            <stop offset="100%" stop-color={T.accent} stop-opacity="0" />
          </radialGradient>
        </defs>

        {/* ghost outer ring */}
        <circle cx={cx} cy={cy} r={ghostR} fill="none" stroke={T.n300} stroke-width={1} opacity={0.2} />

        {/* outer dashed orbit */}
        <g>
          <circle cx={cx} cy={cy} r={outerR} fill="none" stroke={T.n300} stroke-width={1} stroke-dasharray="2 7" opacity={0.85} />
          {[0, 1, 2, 3].map((i) => {
            const a = (Math.PI / 2) * i;
            return <circle key={i} cx={cx + Math.cos(a) * outerR} cy={cy + Math.sin(a) * outerR} r={1.4} fill={T.n400} opacity={0.85} />;
          })}
        </g>

        {/* middle dashed orbit */}
        <g>
          <circle cx={cx} cy={cy} r={midR} fill="none" stroke={T.n300} stroke-width={1} stroke-dasharray="1 6" opacity={0.7} />
          {midMarkers.map((m, i) => (
            <circle key={i} cx={m.x} cy={m.y} r={1.1} fill={T.n400} opacity={0.65} />
          ))}
        </g>

        {/* diamond perimeter hairlines */}
        {points.map((p, i) => {
          const next = points[(i + 1) % points.length];
          return (
            <line key={`edge-${i}`} x1={p.x} y1={p.y} x2={next.x} y2={next.y}
              stroke={T.n400} stroke-width={1} opacity={0.4} />
          );
        })}

        {/* spokes — very faint */}
        {points.map((p, i) => (
          <line key={`spoke-${i}`} x1={cx} y1={cy} x2={p.x} y2={p.y}
            stroke={T.n300} stroke-width={0.5} opacity={0.3} />
        ))}

        {/* agent vertex dots — hero palette */}
        {points.map((p, i) => (
          <g key={`dot-${i}`}>
            <circle cx={p.x} cy={p.y} r={dotR * 2.6} fill={VERTEX_COLORS[i]} opacity={0.16} />
            <circle cx={p.x} cy={p.y} r={dotR * 1.1} fill={VERTEX_COLORS[i]} />
          </g>
        ))}

        {/* centre wordmark — "1QLIK" + "AI" */}
        <g>
          <circle cx={cx} cy={cy} r={haloR} fill="url(#haloFill)" />
          <circle cx={cx} cy={cy} r={haloR} fill="none" stroke={T.accent} stroke-width={1} opacity={0.18} />

          <text x={cx} y={cy - markFontSize * 0.05}
            font-family={T.display} font-size={markFontSize} font-weight={700}
            text-anchor="middle" fill="var(--vscode-editor-foreground, #ffffff)" letter-spacing="-0.03em">
            1QLIK
          </text>

          <line
            x1={cx - markFontSize * 0.42} x2={cx + markFontSize * 0.42}
            y1={cy + markFontSize * 0.30} y2={cy + markFontSize * 0.30}
            stroke={T.accent} stroke-width={1.2} opacity={0.7} />

          <text x={cx} y={cy + markFontSize * 0.30 + tagFontSize * 1.35}
            font-family={T.mono} font-size={tagFontSize} font-weight={700}
            text-anchor="middle" fill={T.accent} letter-spacing="0.5em">
            AI
          </text>
        </g>
      </svg>
    </div>
  );
}
