import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/utils";

interface ScrollToTopProps {
  className?: string;
  showAfter?: number;
}

const ScrollToTop: React.FC<ScrollToTopProps> = ({ className, showAfter = 400 }) => {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const toggleVisibility = () => {
      setIsVisible(window.pageYOffset > showAfter);
    };

    window.addEventListener("scroll", toggleVisibility);
    return () => {
      window.removeEventListener("scroll", toggleVisibility);
    };
  }, [showAfter]);

  const scrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.8, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.8, y: 20 }}
          transition={{ duration: 0.2, ease: [0.2, 1, 0.35, 1] }}
          className={cn("fixed bottom-6 right-6 z-30", className)}
        >
          <button
            type="button"
            onClick={scrollToTop}
            className="scroll-top-button group"
            aria-label="Scroll to top"
          >
            <motion.div whileTap={{ scale: 0.9 }} transition={{ duration: 0.2 }}>
              <ArrowUpIcon aria-hidden="true" className="h-6 w-6" />
            </motion.div>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ScrollToTop;
