import React from "react";
import { Link } from "react-router";
import { motion, useScroll, useSpring } from "framer-motion";
import { LandingConsoleLink } from "./landing-console-link";
import NeoLogo from "#/assets/branding/openhands-logo.svg?react";
import { NAV } from "./landing-copy";

/**
 * Floating glass pill that tightens once the page scrolls, with a reading
 * progress hairline along the top of the viewport.
 */
const NAV_LINK_CLASS =
  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-[var(--lp-ink-2)] transition-colors hover:bg-[var(--lp-line)] hover:text-[var(--lp-ink)]";

const NAV_LINK_DARK_CLASS =
  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-[rgba(255,255,255,0.75)] transition-colors hover:bg-[rgba(255,255,255,0.1)] hover:text-[#fff]";

export interface LandingNavLink {
  href: string;
  label: string;
  badge?: string;
}

export function LandingNav({
  links = NAV.links,
  cta,
  darkTop = false,
}: {
  links?: readonly LandingNavLink[];
  /** Replaces "Try Neo" with an in-app link, e.g. the bots page's own CTA. */
  cta?: { to: string; label: string };
  /** The page starts on a dark hero: light text until the nav tightens. */
  darkTop?: boolean;
} = {}) {
  const { scrollY, scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 30,
    restDelta: 0.001,
  });
  const [scrolled, setScrolled] = React.useState(false);

  React.useEffect(
    () => scrollY.on("change", (y) => setScrolled(y > 24)),
    [scrollY],
  );

  return (
    <>
      <motion.div
        aria-hidden
        className="fixed inset-x-0 top-0 z-50 h-[2px] origin-left"
        style={{ scaleX: progress, background: "var(--lp-gradient)" }}
      />
      <header className="fixed inset-x-0 top-3 z-40 flex justify-center px-4">
        <nav
          className={`flex w-full items-center justify-between gap-4 rounded-full border px-3 py-2 transition-all duration-500 ${
            scrolled
              ? "max-w-3xl border-[var(--lp-line)] bg-[rgba(255,255,255,0.75)] shadow-[var(--lp-shadow)] backdrop-blur-xl"
              : "max-w-6xl border-transparent bg-transparent"
          }`}
        >
          <Link
            to="/"
            className={`flex items-center gap-2 pl-2 ${
              darkTop && !scrolled ? "text-[#fff]" : "text-[var(--lp-ink)]"
            }`}
          >
            <NeoLogo width={22} height={22} className="shrink-0" />
            <span className="text-lg font-semibold tracking-tight">
              {NAV.wordmark}
            </span>
          </Link>
          <div className="hidden items-center gap-1 md:flex">
            {links.map((link) => {
              const className =
                darkTop && !scrolled ? NAV_LINK_DARK_CLASS : NAV_LINK_CLASS;
              const content = (
                <>
                  {link.label}
                  {link.badge && (
                    <span className="lp-gradient-bg rounded-full px-1.5 text-[10px] font-semibold tracking-wide text-[#fff] uppercase">
                      {link.badge}
                    </span>
                  )}
                </>
              );
              return link.href.startsWith("/") ? (
                <Link key={link.href} to={link.href} className={className}>
                  {content}
                </Link>
              ) : (
                <a key={link.href} href={link.href} className={className}>
                  {content}
                </a>
              );
            })}
          </div>
          {cta ? (
            <Link
              to={cta.to}
              className="lp-btn lp-btn-primary px-4 py-2 text-sm"
            >
              {cta.label}
            </Link>
          ) : (
            <LandingConsoleLink
              label={NAV.cta}
              className="lp-btn lp-btn-primary px-4 py-2 text-sm"
            />
          )}
        </nav>
      </header>
    </>
  );
}
