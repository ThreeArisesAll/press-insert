import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { initializeAttribution, trackEvent } from "@/lib/analytics";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const measurementId = import.meta.env.VITE_GA_MEASUREMENT_ID;
const SCROLL_DEPTH_STEPS = [25, 50, 75, 100];
const SECTION_SELECTOR = "section[id], [data-analytics-section]";
const SECTION_EXPOSURE_THRESHOLD = 0.55;

const getScrollDepthPercent = () => {
  const scrollTop = window.scrollY || window.pageYOffset || 0;
  const scrollHeight = document.documentElement.scrollHeight;
  const viewportHeight = window.innerHeight;
  const maxScrollable = Math.max(scrollHeight - viewportHeight, 0);

  if (maxScrollable === 0) {
    return 100;
  }

  return Math.min(100, Math.round((scrollTop / maxScrollable) * 100));
};

const getTrackedSectionId = (element: Element): string | undefined => {
  if (!(element instanceof HTMLElement)) {
    return undefined;
  }

  const explicitId = element.dataset.analyticsSection?.trim();
  if (explicitId) {
    return explicitId;
  }

  const fallbackId = element.id?.trim();
  return fallbackId || undefined;
};

const ensureGtag = () => {
  if (!measurementId || typeof window === "undefined") {
    return;
  }

  if (document.querySelector(`script[data-analytics-id="${measurementId}"]`)) {
    return;
  }

  const gtagScript = document.createElement("script");
  gtagScript.async = true;
  gtagScript.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
  gtagScript.setAttribute("data-analytics-id", measurementId);
  document.head.appendChild(gtagScript);

  window.dataLayer = window.dataLayer || [];
  window.gtag =
    window.gtag ||
    function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };

  window.gtag("js", new Date());
  window.gtag("config", measurementId, { send_page_view: false });
};

const AnalyticsTracker = () => {
  const location = useLocation();

  useEffect(() => {
    initializeAttribution(location.search);
    ensureGtag();
  }, [location.search]);

  useEffect(() => {
    initializeAttribution(location.search);

    if (!measurementId || !window.gtag) {
      return;
    }

    const pagePath = `${location.pathname}${location.search}`;
    const startedAt = Date.now();

    trackEvent("page_view", {
      page_path: pagePath,
      page_pathname: location.pathname,
      page_query: location.search || undefined,
      page_title: document.title,
    });

    const reportEngagement = () => {
      const engagedTimeSec = Math.round((Date.now() - startedAt) / 1000);
      if (engagedTimeSec < 5) {
        return;
      }

      trackEvent("engagement_time", {
        page_path: pagePath,
        page_pathname: location.pathname,
        page_query: location.search || undefined,
        engaged_time_msec: engagedTimeSec * 1000,
      });
    };

    window.addEventListener("pagehide", reportEngagement, { once: true });
    return () => {
      reportEngagement();
      window.removeEventListener("pagehide", reportEngagement);
    };
  }, [location.pathname, location.search]);

  useEffect(() => {
    initializeAttribution(location.search);

    if (!measurementId || !window.gtag) {
      return;
    }

    const pagePath = `${location.pathname}${location.search}`;
    const trackedDepthMilestones = new Set<number>();
    const trackedSections = new Set<string>();

    const reportScrollDepth = () => {
      const depthPercent = getScrollDepthPercent();

      SCROLL_DEPTH_STEPS.forEach((step) => {
        if (depthPercent < step || trackedDepthMilestones.has(step)) {
          return;
        }

        trackedDepthMilestones.add(step);
        trackEvent("scroll_depth", {
          page_path: pagePath,
          page_pathname: location.pathname,
          depth_percent: step,
        });
      });
    };

    const sectionObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting || entry.intersectionRatio < SECTION_EXPOSURE_THRESHOLD) {
            return;
          }

          const sectionId = getTrackedSectionId(entry.target);
          if (!sectionId || trackedSections.has(sectionId)) {
            return;
          }

          trackedSections.add(sectionId);
          trackEvent("section_exposure", {
            page_path: pagePath,
            page_pathname: location.pathname,
            section_id: sectionId,
          });

          sectionObserver.unobserve(entry.target);
        });
      },
      { threshold: [SECTION_EXPOSURE_THRESHOLD] }
    );

    document.querySelectorAll(SECTION_SELECTOR).forEach((node) => {
      const sectionId = getTrackedSectionId(node);
      if (!sectionId) {
        return;
      }

      sectionObserver.observe(node);
    });

    window.addEventListener("scroll", reportScrollDepth, { passive: true });
    window.addEventListener("resize", reportScrollDepth);
    reportScrollDepth();

    return () => {
      window.removeEventListener("scroll", reportScrollDepth);
      window.removeEventListener("resize", reportScrollDepth);
      sectionObserver.disconnect();
    };
  }, [location.pathname, location.search]);

  return null;
};

export default AnalyticsTracker;
