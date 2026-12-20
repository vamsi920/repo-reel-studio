import React from "react";
import { AbsoluteFill } from "remotion";
import { Appear, Backdrop, Cam, Headline, Tilt, sp, ramp } from "../kit/motion";
import { useBeat, useF } from "../kit/score";
import { C, GRADIENT, SITE } from "../kit/theme";
import { Pill, Wordmark } from "../kit/ui";

/** Closing card: wordmark, line, address. */
export function EndCard({ tagline, kind = "light" }: { tagline: string; kind?: "light" | "night" }) {
  const f = useF();
  const b = useBeat();
  const night = kind === "night";
  const logo = sp(f, 0, 14, 120);
  const url = sp(f, b(3), 16, 150);
  return (
    <Backdrop kind={kind}>
      <Cam zoom={[1.02, 1]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 46 }}>
          <div style={{ transform: `scale(${0.85 + logo * 0.15})`, opacity: Math.min(1, logo * 1.4) }}>
            <Wordmark size={150} ink={night ? C.nightInk : C.ink} accent={night ? C.cyan : C.brand} />
          </div>
          <Headline lines={[[tagline]]} size={56} weight={500} color={night ? "#a3b0c4" : C.ink2} at={b(1)} stagger={0} />
          <div style={{ transform: `scale(${url})`, opacity: url, background: GRADIENT, color: "#fff", borderRadius: 999, padding: "22px 52px", fontSize: 40, fontWeight: 600, boxShadow: "0 24px 50px -20px rgba(11,129,183,0.8)" }}>{SITE}</div>
          <Appear at={b(4)}>
            <div style={{ fontSize: 26, color: night ? "#a3b0c4" : C.ink3 }}>For NeoDevX teams · sign in with your Neo account</div>
          </Appear>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

/** A numbered step: words on the left, the product on the right in depth. */
export function StepScene({ n, title, sub, children, kind = "light" }: { n: number; title: string; sub?: string; children: React.ReactNode; kind?: "light" | "white" }) {
  const f = useF();
  const b = useBeat();
  const num = sp(f, 0, 15, 160);
  const turn = ramp(f, 0, b(6) + 20);
  return (
    <Backdrop kind={kind}>
      <div style={{ position: "absolute", left: 110, top: 300, width: 600 }}>
        <div style={{ width: 92, height: 92, borderRadius: 99, background: GRADIENT, color: "#fff", display: "grid", placeItems: "center", fontSize: 48, fontWeight: 650, transform: `scale(${num})`, marginBottom: 34 }}>{n}</div>
        <Headline lines={[title.split(" ")]} size={84} weight={650} align="left" at={3} stagger={2} />
        {sub && (
          <Appear at={b(1)} style={{ marginTop: 18 }}>
            <div style={{ fontSize: 32, color: C.ink2, lineHeight: 1.35 }}>{sub}</div>
          </Appear>
        )}
      </div>
      <div style={{ position: "absolute", left: 700, top: 0, right: 30, bottom: 0 }}>
        <Tilt ry={-14 + turn * 6} rx={5} z={-160 + turn * 60}>
          <div style={{ transform: "scale(0.92)" }}>{children}</div>
        </Tilt>
      </div>
    </Backdrop>
  );
}

export function Kicker({ children, at = 0, tone = "brand" }: { children: React.ReactNode; at?: number; tone?: "brand" | "good" | "grey" }) {
  return (
    <Appear at={at} dy={20}>
      <Pill tone={tone} size={26}>
        {children}
      </Pill>
    </Appear>
  );
}
