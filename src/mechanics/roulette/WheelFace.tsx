import { sectorLabel, themeById, type RouletteContent } from "./content";
import { PointerArt } from "./PointerArt";

const styles = {
  royal: { colors: ["#6e1832", "#0d5b4c", "#223f78", "#805412", "#51265e", "#155d6b"], rim: "#e3c68c", outer: "#452b23" },
  olympus: { colors: ["#233d67", "#435c7d", "#75602d", "#415c50", "#6b5068", "#725333"], rim: "#f0d99a", outer: "#182b44" },
  neon: { colors: ["#5f1a60", "#123f57", "#732849", "#145f55", "#343a78", "#764a18"], rim: "#f0a6c8", outer: "#281439" },
  noir: { colors: ["#292827", "#463b34", "#273b3a", "#4a3033", "#333746", "#51462f"], rim: "#c7b89c", outer: "#23201e" },
};

function wheelPoint(angle: number, radius: number): [number, number] {
  const rad = angle * Math.PI / 180;
  return [50 + radius * Math.sin(rad), 50 - radius * Math.cos(rad)];
}

export function WheelFace({ content, sectors, angle }: {
  content: RouletteContent;
  sectors: readonly string[];
  angle: number;
}) {
  const palette = styles[content.skin];
  const count = sectors.length;
  const span = 360 / Math.max(count, 1);
  return (
    <svg className="fr-wheel" viewBox="0 -14 100 118" data-skin={content.skin} data-pointer={content.pointer} role="img" aria-label="Колесо с темами">
      <circle cx="50" cy="50" r="48" fill={palette.outer} stroke={palette.rim} strokeWidth=".8" />
      <g transform={`rotate(${angle} 50 50)`}>
        {sectors.map((id, index) => {
          const theme = themeById(content, id);
          const title = theme ? sectorLabel(theme) : "—";
          const start = index * span;
          const middle = start + span / 2;
          const [sx, sy] = wheelPoint(start, 45);
          const [ex, ey] = wheelPoint(start + span, 45);
          const [tx, ty] = wheelPoint(middle, 32);
          const color = palette.colors[index === count - 1 && count % palette.colors.length === 1 && count > 1 ? 1 : index % palette.colors.length];
          const size = count >= 12 ? 2.45 : count >= 8 ? 2.9 : 3.8;
          return (
            <g key={id}>
              <title>{title}</title>
              {count === 1 ? <circle cx="50" cy="50" r="45" fill={color} /> : (
                <path d={`M50 50 L${sx} ${sy} A45 45 0 ${span > 180 ? 1 : 0} 1 ${ex} ${ey} Z`} fill={color} stroke={palette.rim} strokeWidth=".2" />
              )}
              <text x={tx} y={ty} transform={`rotate(${middle > 90 && middle < 270 ? middle + 180 : middle} ${tx} ${ty})`}
                textAnchor="middle" dominantBaseline="central" fontSize={size} textLength={title.length * size * 0.6 > 23 ? 23 : undefined} lengthAdjust="spacingAndGlyphs" fill="#fff6e3">{title}</text>
            </g>
          );
        })}
      </g>
      <circle cx="50" cy="50" r="9" fill={palette.outer} stroke={palette.rim} strokeWidth=".55" />
      <text x="50" y="51" textAnchor="middle" dominantBaseline="central" className="fr-wheel__brand">JR</text>
      <svg x="42" y="-13" width="16" height="23" aria-hidden="true"><PointerArt type={content.pointer} /></svg>
    </svg>
  );
}
