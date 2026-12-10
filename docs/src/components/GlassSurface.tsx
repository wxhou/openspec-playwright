import { useEffect, useState, type ReactNode } from "react";
import { GlassLayer, type GlassOptics } from "./liquid-glass/glass-layer";

export type GlassMode = "glass" | "fallback";

export function decideGlassMode(
  webgl2Available: boolean,
  reducedMotion: boolean,
  reducedTransparency = false,
  highContrast = false,
): GlassMode {
  return webgl2Available && !reducedMotion && !reducedTransparency && !highContrast
    ? "glass"
    : "fallback";
}

let webgl2Available: boolean | undefined;

function probeWebGL2(): boolean {
  if (webgl2Available !== undefined) return webgl2Available;
  if (typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  webgl2Available = canvas.getContext("webgl2") !== null;
  return webgl2Available;
}

function useGlassMode(): GlassMode {
  const [mode, setMode] = useState<GlassMode>("fallback");

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const transparency = window.matchMedia("(prefers-reduced-transparency: reduce)");
    const contrast = window.matchMedia("(prefers-contrast: more)");
    const queries = [motion, transparency, contrast];
    const update = () =>
      setMode(
        decideGlassMode(
          probeWebGL2(),
          motion.matches,
          transparency.matches,
          contrast.matches,
        ),
      );
    update();
    for (const query of queries) query.addEventListener("change", update);
    return () => {
      for (const query of queries) query.removeEventListener("change", update);
    };
  }, []);

  return mode;
}

type GlassSurfaceProps = {
  as?: "div" | "nav" | "section";
  className?: string;
  children?: ReactNode;
  live?: boolean;
  tint?: number;
  blur?: number;
  optics?: GlassOptics;
};

/**
 * Hosts one glass surface: the vendored layer draws it, the host's own CSS is the
 * fallback until the layer is ready (and stays the permanent look without WebGL2,
 * with reduced motion, reduced transparency or increased contrast).
 */
export function GlassSurface({
  as = "div",
  className = "",
  children,
  live = false,
  tint = 0.5,
  blur = 6,
  optics,
}: GlassSurfaceProps) {
  const mode = useGlassMode();
  const classes = `glass-surface ${className}`.trim();
  const hostProps = {
    className: classes,
    "data-glass-host": mode === "glass" ? "" : undefined,
  };
  const content = (
    <>
      {mode === "glass" && (
        <GlassLayer
          material="clear"
          tint={tint}
          blur={blur}
          live={live}
          optics={optics}
        />
      )}
      {children}
    </>
  );

  if (as === "nav") return <nav {...hostProps}>{content}</nav>;
  if (as === "section") return <section {...hostProps}>{content}</section>;
  return <div {...hostProps}>{content}</div>;
}
