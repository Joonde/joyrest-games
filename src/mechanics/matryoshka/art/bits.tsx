/**
 * Мелкие рисунки «Игр Матрёшки» (экран зала и телефон): монета JR, Копилка — стеклянная банка с монетами, сердечки, пряник с
 * фигурой (контур — тот же, что обводит телефон: `rules/shapes.ts`), жестяная коробка, табурет, рука в рукаве матрёшки (финал),
 * значки испытаний. По макетам второй версии (`matryoshka-mockups/src/lib.js`, `hall.js`).
 */
import { useMemo, type ReactNode } from "react";
import { shapeOf } from "../rules/shapes";
import type { ShapeId, Style } from "../rules/types";
import { icon, type NestKind } from "./folk";

/** Случайность по зерну (одинаковый рисунок при каждой отрисовке). */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Монета JR: чеканный обод, золото и небольшой блик. */
export function Coin({ className }: { className?: string }) {
  return (
    <svg className={className ? `mt-coin ${className}` : "mt-coin"} viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <radialGradient id="mtCoinGold" cx="32%" cy="24%" r="78%">
          <stop offset="0" stopColor="#FFF2BC" />
          <stop offset=".46" stopColor="#E3C68C" />
          <stop offset="1" stopColor="#A87535" />
        </radialGradient>
      </defs>
      <circle cx="20" cy="21" r="18.5" fill="#6F4A26" opacity=".35" />
      <circle cx="20" cy="20" r="18" fill="url(#mtCoinGold)" stroke="#8B612F" strokeWidth="2.4" />
      {Array.from({ length: 20 }, (_, i) => {
        const a = (i / 20) * Math.PI * 2;
        return <path key={i} d={`M${(20 + Math.cos(a) * 15.2).toFixed(2)} ${(20 + Math.sin(a) * 15.2).toFixed(2)} L${(20 + Math.cos(a) * 16.8).toFixed(2)} ${(20 + Math.sin(a) * 16.8).toFixed(2)}`} stroke="#8B612F" strokeWidth=".8" opacity=".65" />;
      })}
      <circle cx="20" cy="20" r="12.5" fill="none" stroke="#FFF0BC" strokeWidth="1.2" opacity=".8" />
      <circle cx="20" cy="20" r="11.2" fill="none" stroke="#9A7444" strokeWidth="1" opacity=".65" />
      <path d="M10 13 Q14 7 21 6" fill="none" stroke="#FFF8D9" strokeWidth="2.2" strokeLinecap="round" opacity=".85" />
      <text x="20" y="25" textAnchor="middle" fontFamily="Cormorant Garamond, Georgia, serif" fontWeight="700" fontSize="15" fill="#5A3A2E" stroke="#F4DDA6" strokeWidth=".45" paintOrder="stroke">
        JR
      </text>
    </svg>
  );
}

/**
 * Копилка — стеклянная банка с монетами JR (решение владельца: банка оставлена). `count` — монет (по одной за каждого
 * выбывшего), `fill` — доля заполнения 0–1. Надпись «КОПИЛКА» и число — на кремовой этикетке (контраст не зависит от двора).
 */
export function Jar({ count, fill, style, className }: { count: number; fill: number; style: Style; className?: string }) {
  const coins = useMemo(() => {
    const r = seeded(17);
    const level = 196 - Math.max(0, Math.min(1, fill)) * 130;
    const n = Math.round(46 * Math.max(0, Math.min(1, fill))) + (count > 0 ? 6 : 0);
    return Array.from({ length: n }, (_, i) => {
      const x = 34 + r() * 92;
      const y = level + r() * (190 - level);
      return { i, x, y, a: r() * 30 - 15 };
    });
  }, [count, fill]);
  const night = style === "night";
  const clip = `mtJar${night ? "n" : "d"}`;
  return (
    <svg className={className ? `mt-jar ${className}` : "mt-jar"} viewBox="0 0 160 192" aria-hidden="true">
      <defs>
        <linearGradient id="mtJarGlass" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity=".5" />
          <stop offset=".22" stopColor="#FFFFFF" stopOpacity=".08" />
          <stop offset=".72" stopColor="#B9D2E8" stopOpacity=".12" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity=".38" />
        </linearGradient>
        <linearGradient id="mtJarLid" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#F3D27A" />
          <stop offset=".45" stopColor="#B7894B" />
          <stop offset="1" stopColor="#75502C" />
        </linearGradient>
        <radialGradient id="mtJarCoin" cx="35%" cy="25%" r="80%">
          <stop offset="0" stopColor="#FFF0B0" />
          <stop offset=".6" stopColor="#E3C68C" />
          <stop offset="1" stopColor="#A87535" />
        </radialGradient>
      </defs>
      <ellipse cx="80" cy="185" rx="55" ry="5" fill={night ? "#000000" : "#34496B"} opacity=".24" />
      <rect x="22" y="30" width="116" height="160" rx="26" fill={night ? "rgba(227,198,140,.10)" : "rgba(255,255,255,.45)"} />
      <clipPath id={clip}>
        <rect x="24" y="32" width="112" height="156" rx="24" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        {coins.map((c) => (
          <g key={c.i} transform={`rotate(${c.a.toFixed(0)} ${c.x.toFixed(1)} ${c.y.toFixed(1)})`}>
            <ellipse cx={c.x} cy={c.y} rx="11" ry="5.5" fill="url(#mtJarCoin)" stroke="#8B612F" strokeWidth="1.4" />
            <path d={`M${(c.x - 6).toFixed(1)} ${(c.y - 1.8).toFixed(1)} Q${c.x.toFixed(1)} ${(c.y - 4).toFixed(1)} ${(c.x + 5).toFixed(1)} ${(c.y - 1.5).toFixed(1)}`} fill="none" stroke="#FFF0BC" strokeWidth="1" opacity=".75" />
          </g>
        ))}
      </g>
      <rect x="22" y="30" width="116" height="160" rx="26" fill="url(#mtJarGlass)" stroke={night ? "#E3C68C" : "#7A6E66"} strokeWidth="3.5" filter={night ? "url(#mtNeon)" : undefined} />
      <path d="M38 46 Q30 88 37 133" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" opacity={night ? ".2" : ".62"} />
      <path d="M126 54 V102" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" opacity={night ? ".18" : ".45"} />
      <rect x="30" y="8" width="100" height="26" rx="8" fill="url(#mtJarLid)" stroke="#5A3A2E" strokeWidth="2.5" />
      <path d="M39 13 H121" stroke="#FFE8A6" strokeWidth="2" strokeLinecap="round" opacity=".65" />
      <rect x="62" y="14" width="36" height="6" rx="3" fill="#2A1C17" />
      <rect x="40" y="70" width="80" height="54" rx="10" fill="#FBF6F1" stroke="#9A7444" strokeWidth="2" />
      <path d="M47 76 H113 M47 118 H113" stroke="#E3C68C" strokeWidth="1" />
      <text x="80" y="91" textAnchor="middle" fontFamily="Jost, system-ui, sans-serif" fontWeight="600" fontSize="13" fill="#5A3A2E">
        КОПИЛКА
      </text>
      <text x="80" y="117" textAnchor="middle" fontFamily="Cormorant Garamond, Georgia, serif" fontWeight="700" fontSize="27" fill="#362E29">
        {count}
      </text>
    </svg>
  );
}

/** Сердечки: n из total (пустое — перечёркнуто). */
export function Hearts({ n, total, style, className }: { n: number; total: number; style: Style; className?: string }) {
  const night = style === "night";
  return (
    <span className={className ? `mt-hearts ${className}` : "mt-hearts"} role="img" aria-label={`Сердечки: ${n} из ${total}`}>
      {Array.from({ length: Math.max(0, total) }, (_, i) => {
        const on = i < n;
        return (
          <svg key={i} viewBox="0 0 40 40" aria-hidden="true">
            <defs>
              <radialGradient id={`mtHeart${night ? "Night" : "Day"}`} cx="32%" cy="22%" r="82%">
                <stop offset="0" stopColor={night ? "#FF9A85" : "#F4B6A9"} />
                <stop offset=".48" stopColor={night ? "#E0453A" : "#C96F62"} />
                <stop offset="1" stopColor={night ? "#8F160F" : "#8A5148"} />
              </radialGradient>
            </defs>
            <path d="M20 35C8 26 3 19 3 12.5a8.5 8.5 0 0 1 17-2 8.5 8.5 0 0 1 17 2C37 19 32 26 20 35z" fill={on ? `url(#mtHeart${night ? "Night" : "Day"})` : "none"} stroke={night ? "#F3D27A" : "#8A5148"} strokeWidth="2.6" />
            {on && <path d="M9 13 Q11 7 16 9" fill="none" stroke="#FFF4E0" strokeWidth="2.2" strokeLinecap="round" opacity=".7" />}
            {!on && <path d="M14 14l12 12M26 14L14 26" stroke={night ? "#E2CBA6" : "#3D4F7A"} strokeWidth="2.6" strokeLinecap="round" />}
          </svg>
        );
      })}
    </span>
  );
}

/** Значок испытания (контурный, цветом текста). */
export function TrialIcon({ kind, className }: { kind: NestKind; className?: string }) {
  return <svg className={className ? `mt-ico ${className}` : "mt-ico"} viewBox="0 0 40 40" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(kind, "currentColor") }} />;
}

const shapePaths = new Map<ShapeId, string>();
/** Контур фигуры «Пряника» в поле 0…100 (тот же, что обводит телефон). */
export function shapePath(id: ShapeId): string {
  const known = shapePaths.get(id);
  if (known) return known;
  const pts = shapeOf(id).points;
  const d = "M" + pts.map(([x, y]) => `${(x * 64 + 18).toFixed(1)} ${(y * 64 + 18).toFixed(1)}`).join(" L") + " Z";
  shapePaths.set(id, d);
  return d;
}

/** Пряник с фигурой: печёный край, крупа теста, глазурь и золотой прогресс обводки (`prog` 0–1). */
export function Cookie({ shape, prog = 0, cracked = false, night = false, className }: { shape: ShapeId; prog?: number; cracked?: boolean; night?: boolean; className?: string }) {
  const icing = night ? "#F3DFAE" : "#FBF6F1";
  const d = shapePath(shape);
  const crumbs = useMemo(() => {
    const r = seeded([...shape].reduce((sum, ch) => sum + (ch.codePointAt(0) ?? 0), 31));
    return Array.from({ length: 30 }, (_, i) => {
      const a = r() * Math.PI * 2;
      const radius = 10 + r() * 32;
      return { i, x: 50 + Math.cos(a) * radius, y: 50 + Math.sin(a) * radius, r: 0.7 + r() * 1.5, light: i % 3 === 0 };
    });
  }, [shape]);
  const defs = (
    <defs>
      <radialGradient id="mtCookieDough" cx="36%" cy="28%" r="76%">
        <stop offset="0" stopColor="#E9B77E" />
        <stop offset=".48" stopColor="#C8875A" />
        <stop offset=".84" stopColor="#A96035" />
        <stop offset="1" stopColor="#774021" />
      </radialGradient>
      <linearGradient id="mtCookieEdge" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#F0C48F" />
        <stop offset=".45" stopColor="#A96035" />
        <stop offset="1" stopColor="#5F321C" />
      </linearGradient>
    </defs>
  );
  if (cracked)
    return (
      <svg className={className ? `mt-cookie ${className}` : "mt-cookie"} viewBox="0 0 100 100" aria-hidden="true">
        {defs}
        <ellipse cx="50" cy="89" rx="39" ry="6" fill="#3A2115" opacity=".18" />
        <g transform="translate(-3 -2) rotate(-6 50 50)">
          <path d="M50 50 L50 4 A46 46 0 0 0 6 40 Z" fill="url(#mtCookieDough)" stroke="#7A4A2A" strokeWidth="2" />
          <path d="M50 50 L42 38 L47 29 L40 19" fill="none" stroke="#F0C48F" strokeWidth="2" />
        </g>
        <g transform="translate(4 -1) rotate(7 50 50)">
          <path d="M50 50 L50 4 A46 46 0 0 1 92 58 Z" fill="url(#mtCookieDough)" stroke="#7A4A2A" strokeWidth="2" />
          <path d="M50 50 L60 43 L57 34 L67 25" fill="none" stroke="#F0C48F" strokeWidth="2" />
        </g>
        <g transform="translate(-1 5)">
          <path d="M50 50 L92 58 A46 46 0 0 1 6 40 Z" fill="url(#mtCookieDough)" stroke="#7A4A2A" strokeWidth="2" />
        </g>
        <path d={d} fill="none" stroke={icing} strokeWidth="3.4" opacity=".55" />
        <path d={d} fill="none" stroke="#5A3A2E" strokeWidth="1.6" opacity=".7" />
      </svg>
    );
  const p = Math.max(0, Math.min(1, prog));
  return (
    <svg className={className ? `mt-cookie ${className}` : "mt-cookie"} viewBox="0 0 100 100" aria-hidden="true">
      {defs}
      <ellipse cx="50" cy="89" rx="39" ry="6" fill="#3A2115" opacity=".16" />
      <circle cx="50" cy="50" r="46" fill="url(#mtCookieDough)" stroke="url(#mtCookieEdge)" strokeWidth="3" />
      <path d="M17 30 Q27 10 48 7" fill="none" stroke="#F8D5A5" strokeWidth="3" strokeLinecap="round" opacity=".55" />
      {crumbs.map((c) => <circle key={c.i} cx={c.x} cy={c.y} r={c.r} fill={c.light ? "#F3C793" : "#7A4A2A"} opacity={c.light ? ".52" : ".38"} />)}
      <circle cx="50" cy="50" r="40" fill="none" stroke={icing} strokeWidth="2.2" strokeDasharray="2 5" opacity=".88" />
      <circle cx="50" cy="50" r="36.5" fill="none" stroke="#7A4A2A" strokeWidth=".8" opacity=".25" />
      <path d={d} fill="none" stroke={icing} strokeWidth="6" strokeLinejoin="round" opacity=".25" />
      <path d={d} fill="none" stroke="#7A4A2A" strokeWidth="2.2" strokeLinejoin="round" />
      {p > 0 && <path d={d} fill="none" stroke="#F3D27A" strokeWidth="5.2" strokeLinejoin="round" strokeLinecap="round" pathLength={100} strokeDasharray={`${(p * 100).toFixed(1)} 200`} />}
      {p > 0 && <path d={d} fill="none" stroke="#FFF3C2" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" pathLength={100} strokeDasharray={`${(p * 100).toFixed(1)} 200`} opacity=".85" />}
    </svg>
  );
}

const TIN = ["#C96F62", "#7FA889", "#9A8FD0", "#C9A15F"];

/** Жестяная коробка «Пряника»: металл, тиснёный орнамент, крышка и пряник внутри. */
export function TinBox({ n, shape, open, className }: { n: number; shape: ShapeId | null; open: boolean; className?: string }) {
  const pat = TIN[(n - 1) % TIN.length] ?? "#C96F62";
  const gradient = `mtTinBody${n}`;
  const box = (
    <>
      <rect x="18" y="96" width="164" height="78" rx="14" fill={`url(#${gradient})`} stroke="#5A3A2E" strokeWidth="3" />
      <path d="M26 105 H174" stroke="#FFFFFF" strokeWidth="2" opacity=".35" />
      <path d="M18 135 H182" stroke="#FBF6F1" strokeWidth="2.4" strokeDasharray="4 6" opacity=".85" />
      <g fill="none" stroke="#FBF6F1" strokeWidth="1.7" opacity=".68">
        <path d="M42 155 Q52 139 62 155 Q52 169 42 155 Z M52 143 V165 M44 155 H60" />
        <path d="M138 155 Q148 139 158 155 Q148 169 138 155 Z M148 143 V165 M140 155 H156" />
      </g>
      <circle cx="100" cy="135" r="21" fill="#FBF6F1" stroke="#5A3A2E" strokeWidth="3" />
      <circle cx="100" cy="135" r="17" fill="none" stroke="#E3C68C" strokeWidth="1.2" />
      <text x="100" y="144" textAnchor="middle" fontFamily="Cormorant Garamond, Georgia, serif" fontWeight="700" fontSize="26" fill="#362E29">
        {n}
      </text>
    </>
  );
  return (
    <svg className={className ? `mt-tin ${className}` : "mt-tin"} viewBox="0 0 200 180" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" x2="0.85" y1="0" y2="1">
          <stop offset="0" stopColor="#F7DFC0" stopOpacity=".75" />
          <stop offset=".18" stopColor={pat} />
          <stop offset=".72" stopColor={pat} />
          <stop offset="1" stopColor="#5A3A2E" />
        </linearGradient>
        <linearGradient id={`mtTinLid${n}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#FFF2D4" stopOpacity=".85" />
          <stop offset=".28" stopColor={pat} />
          <stop offset="1" stopColor="#69432D" />
        </linearGradient>
        <radialGradient id="mtCookieDough" cx="36%" cy="28%" r="76%">
          <stop offset="0" stopColor="#E9B77E" />
          <stop offset=".5" stopColor="#C8875A" />
          <stop offset="1" stopColor="#774021" />
        </radialGradient>
      </defs>
      <ellipse cx="100" cy="169" rx="80" ry="7" fill="#302019" opacity=".2" />
      {!open || !shape ? (
        <>
          <rect x="12" y="78" width="176" height="24" rx="8" fill={`url(#mtTinLid${n})`} stroke="#5A3A2E" strokeWidth="3" />
          <path d="M23 83 H177" stroke="#FFF3D5" strokeWidth="2" opacity=".55" />
          {box}
          <g fill="#FBF6F1" opacity=".75">
            <circle cx="40" cy="160" r="3" />
            <circle cx="160" cy="160" r="3" />
            <circle cx="40" cy="112" r="3" />
            <circle cx="160" cy="112" r="3" />
          </g>
        </>
      ) : (
        <>
          <g transform="translate(14 46) rotate(-24 20 10)">
            <rect x="0" y="0" width="70" height="20" rx="7" fill={`url(#mtTinLid${n})`} stroke="#5A3A2E" strokeWidth="3" />
            <path d="M8 4 H62" stroke="#FFF3D5" strokeWidth="2" opacity=".55" />
          </g>
          <rect x="22" y="90" width="156" height="14" rx="5" fill="#3E281E" />
          <path d="M29 93 H171" stroke="#E3C68C" strokeWidth="2" opacity=".6" />
          <g transform="translate(48 0) scale(1.04)">
            <circle cx="50" cy="50" r="46" fill="url(#mtCookieDough)" stroke="#7A4A2A" strokeWidth="3" />
            <path d="M17 30 Q27 10 48 7" fill="none" stroke="#F8D5A5" strokeWidth="3" strokeLinecap="round" opacity=".55" />
            <circle cx="50" cy="50" r="40" fill="none" stroke="#FBF6F1" strokeWidth="2.2" strokeDasharray="2 5" opacity=".88" />
            <path d={shapePath(shape)} fill="none" stroke="#FBF6F1" strokeWidth="6" strokeLinejoin="round" opacity=".25" />
            <path d={shapePath(shape)} fill="none" stroke="#5A3A2E" strokeWidth="2.5" strokeLinejoin="round" />
          </g>
          {box}
        </>
      )}
    </svg>
  );
}

/** Табурет «Стульев»: деревянное сиденье, резной край и прочные ножки. */
export function Stool({ className }: { className?: string }) {
  return (
    <svg className={className ? `mt-stool ${className}` : "mt-stool"} viewBox="0 0 40 36" aria-hidden="true">
      <defs>
        <linearGradient id="mtStoolWood" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#F3D27A" />
          <stop offset=".42" stopColor="#C9A15F" />
          <stop offset="1" stopColor="#80532E" />
        </linearGradient>
      </defs>
      <ellipse cx="20" cy="34" rx="16" ry="2" fill="#2B1C15" opacity=".2" />
      <path d="M10 13 L7 34 M30 13 L33 34" stroke="#5A3A2E" strokeWidth="4" strokeLinecap="round" />
      <path d="M10 14 L8 32 M30 14 L32 32" stroke="#B9894B" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M10 25 H30" stroke="#5A3A2E" strokeWidth="3" strokeLinecap="round" />
      <path d="M11 24 H29" stroke="#D7AE65" strokeWidth="1" strokeLinecap="round" />
      <rect x="4" y="6" width="32" height="7" rx="3.5" fill="url(#mtStoolWood)" stroke="#5A3A2E" strokeWidth="2" />
      <path d="M8 8 H32" stroke="#FFE3A0" strokeWidth="1.4" strokeLinecap="round" opacity=".7" />
      <path d="M12 10 Q16 7 20 10 Q24 13 28 10" fill="none" stroke="#8B612F" strokeWidth="1" opacity=".7" />
      <circle cx="9" cy="9.5" r="1" fill="#5A3A2E" />
      <circle cx="31" cy="9.5" r="1" fill="#5A3A2E" />
    </svg>
  );
}

/** Рука в рукаве матрёшки: камень, ножницы, бумага; левая — коралловый рукав, правая — шалфейный (решение владельца). */
export function Hand({ kind, side, className }: { kind: "r" | "p" | "s" | null; side: "L" | "R"; className?: string }) {
  const skin = "#F3D9C4";
  const line = "#5A3A2E";
  const sleeve = side === "L" ? "#C96F62" : "#7FA889";
  let palm: ReactNode;
  if (kind === "r")
    palm = (
      <>
        <rect x="300" y="150" width="150" height="130" rx="54" fill={skin} stroke={line} strokeWidth="5" />
        <path d="M340 160 v40 M375 156 v44 M410 160 v40" stroke={line} strokeWidth="4" strokeLinecap="round" />
        <rect x="292" y="210" width="70" height="44" rx="22" fill={skin} stroke={line} strokeWidth="5" />
      </>
    );
  else if (kind === "p")
    palm = (
      <>
        <rect x="300" y="160" width="130" height="120" rx="40" fill={skin} stroke={line} strokeWidth="5" />
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x="420" y={150 + i * 32} width="120" height="28" rx="14" fill={skin} stroke={line} strokeWidth="5" />
        ))}
        <rect x="330" y="104" width="34" height="80" rx="17" fill={skin} stroke={line} strokeWidth="5" transform="rotate(-30 347 144)" />
      </>
    );
  else if (kind === "s")
    palm = (
      <>
        <rect x="300" y="160" width="140" height="120" rx="50" fill={skin} stroke={line} strokeWidth="5" />
        <rect x="400" y="132" width="150" height="30" rx="15" fill={skin} stroke={line} strokeWidth="5" transform="rotate(-16 420 145)" />
        <rect x="400" y="198" width="150" height="30" rx="15" fill={skin} stroke={line} strokeWidth="5" transform="rotate(16 420 215)" />
        <path d="M340 240 h60" stroke={line} strokeWidth="4" strokeLinecap="round" />
      </>
    );
  else
    // Жест ещё не открыт: кулак «Раз, два, три!» (тот же камень, но наклонён — качается).
    palm = (
      <>
        <rect x="300" y="150" width="150" height="130" rx="54" fill={skin} stroke={line} strokeWidth="5" />
        <path d="M340 160 v40 M375 156 v44 M410 160 v40" stroke={line} strokeWidth="4" strokeLinecap="round" />
      </>
    );
  return (
    <svg className={className ? `mt-hand ${className}` : "mt-hand"} viewBox="0 0 560 400" aria-hidden="true">
      <defs>
        <linearGradient id={`mtHandSleeve${side}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#FFF2D4" stopOpacity=".32" />
          <stop offset=".46" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="1" stopColor="#2A160E" stopOpacity=".35" />
        </linearGradient>
        <linearGradient id="mtHandCuff" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#9A7444" />
          <stop offset=".45" stopColor="#FFF0B0" />
          <stop offset="1" stopColor="#B7894B" />
        </linearGradient>
      </defs>
      <g transform={side === "R" ? "translate(560 0) scale(-1 1)" : undefined}>
        <path d="M-20 120 L250 130 C275 132 300 150 300 215 C300 280 275 298 250 300 L-20 310 Z" fill={sleeve} stroke={line} strokeWidth="5" />
        <path d="M-20 120 L250 130 C275 132 300 150 300 215 C300 280 275 298 250 300 L-20 310 Z" fill={`url(#mtHandSleeve${side})`} />
        <path d="M220 128 C250 140 262 175 262 215 C262 255 250 290 220 302" fill="none" stroke="url(#mtHandCuff)" strokeWidth="16" />
        <path d="M228 134 C250 153 253 183 253 215 C253 247 250 277 228 296" fill="none" stroke="#FFF0BC" strokeWidth="2" opacity=".65" />
        <path d="M20 145 Q130 130 230 150 M20 286 Q130 300 230 280" fill="none" stroke="#FFF4E0" strokeWidth="2" opacity=".22" />
        <g fill="#FBF6F1">
          {[150, 190, 230, 270].map((y) => (
            <circle key={y} cx="120" cy={y} r="7" />
          ))}
          {[170, 210, 250].map((y) => (
            <circle key={`b${y}`} cx="60" cy={y} r="6" />
          ))}
        </g>
        {palm}
      </g>
    </svg>
  );
}
