import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';
import { ArrowUp } from 'lucide-react';

export const EASE_ARCHITECTURAL = [0.16, 1, 0.3, 1] as const;

export const VIEWPORT_ONCE = {
  once: true,
  amount: 0.12,
} as const;

/**
 * Razor-thin, spring-damped scroll progress bar pinned to the top viewport edge.
 * Uses GPU-composited scaleX only.
 */
export function ScrollProgressBar({ className = '' }: { className?: string }) {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 30,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className={`fixed top-0 left-0 right-0 h-[2.5px] origin-left bg-gradient-to-r from-[#10A878] via-[#22C993] to-[#10A878] z-50 pointer-events-none ${className}`}
    />
  );
}

interface ScrollRevealProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  duration?: number;
  distance?: number;
  direction?: 'up' | 'down' | 'left' | 'right' | 'none';
  /** Set true for above-the-fold hero content so it animates immediately on mount without waiting for scroll */
  immediate?: boolean;
}

/**
 * Architectural viewport reveal using compositor-only transform + opacity.
 */
export function ScrollReveal({
  children,
  className = '',
  delay = 0,
  duration = 0.55,
  distance = 22,
  direction = 'up',
  immediate = false,
}: ScrollRevealProps) {
  const offset =
    direction === 'up'
      ? { x: 0, y: distance }
      : direction === 'down'
        ? { x: 0, y: -distance }
        : direction === 'left'
          ? { x: distance, y: 0 }
          : direction === 'right'
            ? { x: -distance, y: 0 }
            : { x: 0, y: 0 };

  if (immediate) {
    return (
      <motion.div
        initial={{ opacity: 0, x: offset.x, y: offset.y }}
        animate={{ opacity: 1, x: 0, y: 0 }}
        transition={{ duration, delay, ease: EASE_ARCHITECTURAL }}
        className={className}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, x: offset.x, y: offset.y }}
      whileInView={{ opacity: 1, x: 0, y: 0 }}
      viewport={VIEWPORT_ONCE}
      transition={{ duration, delay, ease: EASE_ARCHITECTURAL }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

interface ScrollStaggerProps {
  children: React.ReactNode;
  className?: string;
  staggerDelay?: number;
  immediate?: boolean;
}

/**
 * Staggered grid/list reveal orchestrator. Pair with ScrollStaggerItem children.
 */
export function ScrollStagger({
  children,
  className = '',
  staggerDelay = 0.055,
  immediate = false,
}: ScrollStaggerProps) {
  const variants = {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: staggerDelay,
      },
    },
  };

  if (immediate) {
    return (
      <motion.div
        variants={variants}
        initial="hidden"
        animate="visible"
        className={className}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      variants={variants}
      initial="hidden"
      whileInView="visible"
      viewport={VIEWPORT_ONCE}
      className={className}
    >
      {children}
    </motion.div>
  );
}

interface ScrollStaggerItemProps {
  children: React.ReactNode;
  className?: string;
  hoverLift?: boolean;
}

export function ScrollStaggerItem({
  children,
  className = '',
  hoverLift = false,
}: ScrollStaggerItemProps) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 18 },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.48, ease: EASE_ARCHITECTURAL },
        },
      }}
      whileHover={
        hoverLift
          ? {
              y: -3,
              transition: { duration: 0.2, ease: EASE_ARCHITECTURAL },
            }
          : undefined
      }
      className={className}
    >
      {children}
    </motion.div>
  );
}

interface ScrollParallaxProps {
  children: React.ReactNode;
  className?: string;
  /** Vertical travel in pixels across scroll span (positive moves down, negative moves up) */
  offsetY?: number;
  subtleScale?: boolean;
}

/**
 * Smooth scroll-linked parallax container driven by spring-smoothed scroll progress.
 */
export function ScrollParallax({
  children,
  className = '',
  offsetY = -24,
  subtleScale = true,
}: ScrollParallaxProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  });
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 160,
    damping: 26,
    restDelta: 0.001,
  });

  const y = useTransform(smoothProgress, [0, 1], [-offsetY * 0.65, offsetY]);
  const scale = useTransform(smoothProgress, [0, 0.5, 1], [0.985, 1, 0.992]);

  return (
    <div ref={ref} className={className}>
      <motion.div style={subtleScale ? { y, scale } : { y }}>
        {children}
      </motion.div>
    </div>
  );
}

/**
 * Crisp transition container for route/view switches inside portals and layouts.
 */
export function MotionViewSwitch({
  viewKey,
  children,
  className = '',
}: {
  viewKey: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      key={viewKey}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: EASE_ARCHITECTURAL }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Floating smooth scroll-to-top button that appears after scrolling down.
 */
export function ScrollToTopButton() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 420);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Scroll back to top"
          initial={{ opacity: 0, y: 14, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.9 }}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.95 }}
          transition={{ duration: 0.2, ease: EASE_ARCHITECTURAL }}
          className="fixed bottom-6 right-6 z-40 w-10 h-10 rounded-xl border border-slate-200 dark:border-[#24395D] bg-white/95 dark:bg-[#121E36]/95 backdrop-blur-md text-[#10213D] dark:text-white shadow-lg hover:border-[#10A878] hover:text-[#10A878] flex items-center justify-center cursor-pointer"
        >
          <ArrowUp className="w-4 h-4" />
        </motion.button>
      )}
    </AnimatePresence>
  );
}
