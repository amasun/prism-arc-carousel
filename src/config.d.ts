/** 各项含义和默认值见 config.js */
export interface HeroConfig {
  ring: {
    diameter: number;
    gap: number;
    corner: number;
    pace: number;
    size: {
      square: number;
      portrait: number;
      landscape: number;
    };
    tilt: {
      x: number;
      y: number;
      z: number;
    };
    parallax: number;
    recede: number;
  };
  dissolve: {
    bandTime: number;
    zone: number;
    entryOffset: number;
    ease: number;
    reach: number;
    pull: number;
    fade: number;
    grainSize: number;
    grainVariation: number;
    grainDepth: number;
  };
  heat: {
    amount: number;
    glow: number;
    reach: number;
    flow: number;
  };
  intro: {
    distance: number;
    stagger: number;
    duration: number;
    strength: number;
  };
  hover: {
    time: number;
    streakStretch: number;
    streakBlur: number;
    beamWidth: number;
    beamChroma: number;
    beamSplit: number;
    beamFlow: number;
  };
  exit: {
    duration: number;
    range: number;
    blur: number;
  };
  beam: {
    strength: number;
    width: number;
    turn: number;
    split: number;
    rate: number;
    span: number;
    softness: number;
    saturation: number;
    tint: number;
    tintDetail: number;
    clearance: number;
    pulse: number;
  };
  rim: {
    blur: number;
    depth: number;
    reach: number;
  };
  ascii: {
    glyphs: string;
    cell: number;
    renderer: 'auto' | '2d';
    zoom: number;
    spread: number;
    motion: number;
    halo: number;
    haloFlow: number;
    strength: {
      dark: number;
      light: number;
    };
  };
  button: {
    width: number;
    height: number;
    radius: number;
  };
  stage: {
    heightScale: number;
    fill: number;
  };
}

export const DEFAULTS: HeroConfig;
