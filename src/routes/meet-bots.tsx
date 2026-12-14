import { MotionConfig } from "framer-motion";
import { LandingNav } from "#/components/features/landing/landing-nav";
import { LandingFooter } from "#/components/features/landing/landing-footer";
import { BotsPageHero } from "#/components/features/landing/bots-page-hero";
import {
  BotsBuildSection,
  BotsCharacterSection,
  BotsControlSection,
  BotsCrewSection,
  BotsCtaSection,
  BotsGuardrailsSection,
  BotsModulesSection,
  BotsRhythmSection,
  BotsTeamSection,
} from "#/components/features/landing/bots-page-sections";
import {
  BOTS_APP_PATH,
  BOTS_NAV,
} from "#/components/features/landing/bots-page-copy";
import "#/components/features/landing/landing.css";

/**
 * Public launch page for Neo Bots at /meet-bots. Standalone like the
 * welcome page (see `isMarketingPage` in src/root.tsx): no backend or
 * sign-in needed to read it. The builder demo and the approval cards are
 * local previews; every "Build" button opens the real gallery at /bots.
 */
export default function MeetBots() {
  return (
    <MotionConfig reducedMotion="user">
      <div data-testid="meet-bots-page" className="lp-root min-h-screen">
        <LandingNav
          links={BOTS_NAV.links}
          cta={{ to: BOTS_APP_PATH, label: BOTS_NAV.cta }}
          darkTop
        />
        <main>
          <BotsPageHero />
          <BotsTeamSection />
          <BotsBuildSection />
          <BotsModulesSection />
          <BotsControlSection />
          <BotsRhythmSection />
          <BotsCharacterSection />
          <BotsCrewSection />
          <BotsGuardrailsSection />
          <BotsCtaSection />
        </main>
        <LandingFooter />
      </div>
    </MotionConfig>
  );
}
