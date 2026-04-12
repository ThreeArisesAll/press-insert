import { Suspense, lazy } from "react";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { MotionConfig } from "framer-motion";
import Index from "./pages/Index";
import AnalyticsTracker from "@/components/AnalyticsTracker";
import { MotionPreferenceProvider } from "@/hooks/useMotionPreference";
import { useMotionPreference } from "@/hooks/motionPreference";

const PaymentSuccess = lazy(() => import("./pages/PaymentSuccess"));
const PaymentFailed = lazy(() => import("./pages/PaymentFailed"));
const PaymentCancelled = lazy(() => import("./pages/PaymentCancelled"));
const Download = lazy(() => import("./pages/Download"));
const TextExpanderAlternative = lazy(() => import("./pages/TextExpanderAlternative"));
const TextExpanderForSupportTeams = lazy(() => import("./pages/TextExpanderForSupportTeams"));
const TextExpanderForSalesTeams = lazy(() => import("./pages/TextExpanderForSalesTeams"));
const TextExpanderForDevTeams = lazy(() => import("./pages/TextExpanderForDevTeams"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

const AppContent = () => {
  const { forceMotion } = useMotionPreference();

  return (
    <MotionConfig reducedMotion={forceMotion ? "never" : "user"}>
      <TooltipProvider>
        <Sonner />
        <BrowserRouter>
          <AnalyticsTracker />
          <Suspense fallback={null}>
            <Routes>
              <Route path="/" element={<Index />} />

              <Route path="/payment/success" element={<PaymentSuccess />} />
              <Route path="/payment/failed" element={<PaymentFailed />} />
              <Route path="/payment/cancelled" element={<PaymentCancelled />} />

              <Route path="/download" element={<Download />} />
              <Route path="/text-expander-alternative" element={<TextExpanderAlternative />} />
              <Route
                path="/text-expander-for-support-teams"
                element={<TextExpanderForSupportTeams />}
              />
              <Route
                path="/text-expander-for-sales-teams"
                element={<TextExpanderForSalesTeams />}
              />
              <Route
                path="/text-expander-for-dev-teams"
                element={<TextExpanderForDevTeams />}
              />

              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </TooltipProvider>
    </MotionConfig>
  );
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
      <MotionPreferenceProvider>
        <AppContent />
      </MotionPreferenceProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
