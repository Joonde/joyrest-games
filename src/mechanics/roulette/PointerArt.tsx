import { createContext, useContext, useId, type CSSProperties } from "react";
import type { PointerId } from "./content";

const PointerPaint = createContext("");

const Pointers = {
  arrow: Arrow, bottle: Bottle, dagger: Dagger, sword: Sword, spear: Spear,
  trident: Trident, key: Key, scepter: Scepter, quill: Quill,
};

/** Одни и те же рисунки из прототипа на колесе и в предпросмотре. */
export function PointerArt({ type }: { type: PointerId }) {
  const id = "fr-pointer-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const Drawing = Pointers[type];
  const colors = {
    "--fr-pointer-metal": `url(#${id}-metal)`,
    "--fr-pointer-steel": `url(#${id}-steel)`,
    "--fr-pointer-gem": `url(#${id}-gem)`,
  } as CSSProperties;
  return (
    <PointerPaint.Provider value={id}>
      <g style={colors}><Drawing /></g>
    </PointerPaint.Provider>
  );
}

function MetalDefs() {
  const id = useContext(PointerPaint);
  return (
    <defs>
      <linearGradient id={id + "-metal"} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#FFF4C8" />
        <stop offset=".28" stopColor="#E9CD8B" />
        <stop offset=".52" stopColor="#A87A33" />
        <stop offset=".74" stopColor="#F1D99C" />
        <stop offset="1" stopColor="#6D481B" />
      </linearGradient>
      <linearGradient id={id + "-steel"} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#4B5660" />
        <stop offset=".32" stopColor="#E5E8E5" />
        <stop offset=".5" stopColor="#FFFFFF" />
        <stop offset=".68" stopColor="#A6B0B4" />
        <stop offset="1" stopColor="#39434D" />
      </linearGradient>
      <radialGradient id={id + "-gem"} cx="35%" cy="28%" r="70%">
        <stop offset="0" stopColor="#FFB0B7" />
        <stop offset=".38" stopColor="#A92C46" />
        <stop offset="1" stopColor="#4D1023" />
      </radialGradient>
    </defs>
  )
}

function Arrow() {
  return (
    <svg viewBox="0 0 90 112" className="pointer-svg">
      <MetalDefs />
      <path d="M45 4 73 24 63 70 45 106 27 70 17 24Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="2" />
      <path d="M45 14 61 28 54 64 45 84 36 64 29 28Z" fill="#332213" opacity=".36" />
      <circle cx="45" cy="25" r="9" fill="#FFF1C0" />
      <circle cx="42" cy="22" r="3" fill="#FFFFFF" />
    </svg>
  )
}

function Dagger() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M45 64h10l-2 58-3 24-3-24Z" fill="var(--fr-pointer-steel)" stroke="#F5F2DE" strokeWidth="1.2" />
      <path d="M50 66v66" stroke="#5C6670" strokeWidth="1.5" opacity=".65" />
      <path d="M19 53q31 16 62 0l-7 14q-24 11-48 0Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.5" />
      <path d="M40 24h20l-3 31H43Z" fill="#2A1B18" stroke="#C69D5C" strokeWidth="2" />
      <path d="M43 29h14M42 37h15M42 45h15" stroke="#C69D5C" strokeWidth="2" />
      <path d="m50 4 12 10-4 12H42l-4-12Z" fill="var(--fr-pointer-metal)" />
      <circle cx="50" cy="14" r="7" fill="var(--fr-pointer-gem)" stroke="#FFD5BC" strokeWidth="1.5" />
      <path d="M47 71 46 119" stroke="#FFFFFF" strokeOpacity=".7" strokeWidth="2" />
    </svg>
  )
}

function Sword() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M41 55h18l-3 68-6 24-6-24Z" fill="var(--fr-pointer-steel)" stroke="#FFF6D9" strokeWidth="1.5" />
      <path d="M50 62v70" stroke="#65717B" strokeWidth="2" />
      <path d="M46 64 45 119" stroke="#FFFFFF" strokeOpacity=".75" strokeWidth="2" />
      <path d="M15 47q35 20 70 0l-8 15q-27 12-54 0Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="2" />
      <path d="M40 18h20l-3 31H43Z" fill="#2B1B19" stroke="#D2AB65" strokeWidth="2" />
      <path d="m43 23 14 7M42 32l14 7M42 41l14 7" stroke="#D2AB65" strokeWidth="2" />
      <path d="m50 2 11 9-3 11H42l-3-11Z" fill="var(--fr-pointer-metal)" />
      <path d="m50 7 5 5-5 5-5-5Z" fill="var(--fr-pointer-gem)" />
      <path d="m15 47 8 15M85 47l-8 15" stroke="#FFF0B7" strokeWidth="2" />
    </svg>
  )
}

function Spear() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M46 16h8l-1 107h-6Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1" />
      <path d="M43 103h14l4 16-11 27-11-27Z" fill="var(--fr-pointer-steel)" stroke="#FFF4D2" strokeWidth="1.5" />
      <path d="M50 107v31" stroke="#FFFFFF" strokeOpacity=".7" strokeWidth="2" />
      <path d="M43 80 24 96l19 5M57 80l19 16-19 5" fill="#79243A" stroke="#C99078" strokeWidth="1.5" />
      <path d="M42 76h16v9H42Z" fill="var(--fr-pointer-metal)" />
      <path d="m50 2 10 10-10 10-10-10Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" />
      <circle cx="50" cy="12" r="4" fill="var(--fr-pointer-gem)" />
      <path d="M45 23h10M45 32h10M45 41h10" stroke="#FFF0B7" strokeOpacity=".65" strokeWidth="2" />
    </svg>
  )
}

function Trident() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M46 12h8l-2 107h-5Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.2" />
      <path d="M47 108h6l3 36-6 5-6-5Z" fill="var(--fr-pointer-steel)" />
      <path d="M45 107q-18 2-20 19l-2 12 7-2 5-16 8-5M55 107q18 2 20 19l2 12-7-2-5-16-8-5" fill="var(--fr-pointer-steel)" stroke="#E9E4CD" strokeWidth="1.5" />
      <path d="m23 138 1-14 7-7M77 138l-1-14-7-7" stroke="#FFFFFF" strokeOpacity=".65" strokeWidth="2" />
      <path d="M41 96h18v13H41Z" fill="var(--fr-pointer-metal)" />
      <path d="M50 4c15 0 22 9 22 19H28c0-10 7-19 22-19Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.5" />
      <path d="M38 21q12-12 24 0" fill="none" stroke="#FFF0B7" strokeWidth="2" />
      <circle cx="50" cy="15" r="6" fill="var(--fr-pointer-gem)" />
      <path d="M45 40h10M45 50h10M45 60h10" stroke="#FFF0B7" strokeOpacity=".65" strokeWidth="2" />
    </svg>
  )
}

function Key() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M50 3c17 0 29 11 29 25S67 53 50 53 21 41 21 28 33 3 50 3Zm0 11c-10 0-17 6-17 14s7 14 17 14 17-6 17-14-7-14-17-14Z" fill="var(--fr-pointer-metal)" fillRule="evenodd" stroke="#FFF0B7" strokeWidth="1.5" />
      <path d="M50 14c8 0 14 5 14 12s-6 13-14 13-14-5-14-13 6-12 14-12Z" fill="#2B2118" stroke="#FFF0B7" strokeWidth="2" />
      <path d="M45 50h10l3 78H47Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.2" />
      <path d="M54 109h18v10H54M54 124h13v10H54M54 137h20v8H54" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.2" />
      <path d="M43 62h14M43 72h14M43 82h14" stroke="#6D481B" strokeWidth="2" />
      <path d="m32 7 5 8M68 7l-5 8M50 3v10" stroke="#FFF0B7" strokeWidth="2" />
      <circle cx="50" cy="26" r="5" fill="var(--fr-pointer-gem)" />
      <path d="M48 52 50 126" stroke="#FFF7D5" strokeOpacity=".65" strokeWidth="2" />
    </svg>
  )
}

function Scepter() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M45 43h10l2 91-7 13-7-13Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.4" />
      <path d="M40 55h20v10H40ZM41 76h18v8H41Z" fill="#6E1832" stroke="#E3C68C" strokeWidth="1.5" />
      <path d="M50 2 58 10l12-2 2 12 10 8-7 10 2 12-12 3-7 10-9-7-12 2-5-11-10-5 3-12-6-10 10-7 3-12 12 2Z" fill="var(--fr-pointer-metal)" stroke="#FFF0B7" strokeWidth="1.5" />
      <circle cx="50" cy="29" r="17" fill="#2B2118" stroke="#FFF0B7" strokeWidth="2" />
      <circle cx="50" cy="29" r="11" fill="var(--fr-pointer-gem)" />
      <path d="M45 23q5-6 10 0" fill="none" stroke="#FFD3CF" strokeWidth="3" strokeLinecap="round" />
      <path d="M47 91 49 127" stroke="#FFF7D5" strokeOpacity=".65" strokeWidth="2" />
    </svg>
  )
}

function Quill() {
  return (
    <svg viewBox="0 0 100 150" className="pointer-svg">
      <MetalDefs />
      <path d="M23 4C66 2 88 35 77 71 69 97 51 115 42 145l-5-29C17 88 8 43 23 4Z" fill="#E8DCC4" stroke="#FFF0CF" strokeWidth="1.5" />
      <path d="M25 10C43 34 53 66 43 137" fill="none" stroke="var(--fr-pointer-metal)" strokeWidth="4" strokeLinecap="round" />
      <path d="m28 20 30 8M24 31l39 10M22 43l42 9M24 55l38 9M28 68l30 8M32 81l22 7M37 94l13 5" stroke="#9C825C" strokeWidth="2" strokeLinecap="round" />
      <path d="M25 16C16 44 25 79 39 104" fill="none" stroke="#FFFFFF" strokeOpacity=".65" strokeWidth="3" />
      <path d="M43 133 42 146 38 148 38 141Z" fill="var(--fr-pointer-steel)" />
      <path d="M67 22q12 24 3 45" fill="none" stroke="#B49C73" strokeWidth="2" />
      <circle cx="24" cy="9" r="5" fill="var(--fr-pointer-gem)" />
    </svg>
  )
}

function Bottle() {
  return (
    <svg viewBox="0 0 90 142" className="pointer-svg bottle-svg">
      <defs>
        <linearGradient id="bottle-glass" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#071C14" /><stop offset=".28" stopColor="#2D7451" /><stop offset=".47" stopColor="#7CB38D" /><stop offset=".62" stopColor="#174C34" /><stop offset="1" stopColor="#061710" /></linearGradient>
        <linearGradient id="bottle-foil" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFF0B5" /><stop offset=".5" stopColor="#C49B4C" /><stop offset="1" stopColor="#73501D" /></linearGradient>
      </defs>
      <g transform="rotate(180 45 71)">
        <path d="M35 8h20v35c0 8 14 15 18 29 4 13 5 44 2 56-2 8-9 10-30 10S17 136 15 128c-3-12-2-43 2-56 4-14 18-21 18-29Z" fill="url(#bottle-glass)" stroke="#A4C2A4" strokeOpacity=".65" strokeWidth="1.4" />
        <path d="M34 8h22v27H34Z" fill="url(#bottle-foil)" />
        <path d="M35 13h20M35 20h20M35 28h20" stroke="#FFF0B5" strokeOpacity=".55" />
        <path d="M23 80c13 4 31 4 44 0l2 34c-14 5-34 5-48 0Z" fill="#F2E4C8" stroke="#B58B48" />
        <path d="M28 87h34M28 108h34" stroke="#B58B48" strokeOpacity=".5" />
        <text x="45" y="102" textAnchor="middle" transform="rotate(180 45 102)" fontFamily="Cormorant Garamond, serif" fontWeight="700" fontSize="15" fill="#4A281D">FATE</text>
        <path d="M29 48c-8 18-8 48-5 60" fill="none" stroke="#D6FFE0" strokeOpacity=".48" strokeWidth="4" strokeLinecap="round" />
        <ellipse cx="45" cy="8" rx="11" ry="3" fill="#E7C675" />
      </g>
    </svg>
  )
}
