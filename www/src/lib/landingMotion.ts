import { type HTMLMotionProps, type Variants } from "framer-motion";

type RevealOrder = number | undefined;
type LandingViewport = NonNullable<HTMLMotionProps<"div">["viewport"]>;

export const LANDING_VIEWPORT: LandingViewport = {
  once: true,
  margin: "-80px 0px -80px 0px",
  amount: 0.3,
};

export const LANDING_REVEAL_EASE: [number, number, number, number] = [0.235, 1, 0.355, 1];
export const LANDING_REVEAL_DURATION = 0.6;
export const LANDING_REVEAL_STAGGER = 0.1;

export const landingRevealVariants: Variants = {
  hidden: {
    opacity: 0,
    y: 24,
    scale: 0.95,
    filter: "blur(8px)",
  },
  visible: (order: RevealOrder = 0) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    filter: "blur(0px)",
    transition: {
      duration: LANDING_REVEAL_DURATION,
      delay: order * LANDING_REVEAL_STAGGER,
      ease: LANDING_REVEAL_EASE,
    },
  }),
};

export const landingRevealProps = (order = 0) => ({
  initial: "hidden" as const,
  whileInView: "visible" as const,
  viewport: LANDING_VIEWPORT,
  variants: landingRevealVariants,
  custom: order,
});
