import { useLocation } from "react-router-dom";
import { useEffect } from "react";
import { usePageSeo } from "@/lib/seo";

const NotFound = () => {
  const location = useLocation();

  usePageSeo({
    title: "Page Not Found",
    description: "The page you requested does not exist.",
    path: location.pathname || "/404",
    robots: "noindex, nofollow",
  });

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center">
        <h1 className="text-5xl text-foreground font-bold mb-8 cursor-default">404</h1>
        <p className="text-xl text-foreground-variant mb-4 cursor-default">Oops! Page not found!</p>
        <a
          href="/"
          className="text-foreground hover:text-primary transition-colors duration-200 cursor-pointer"
        >
          BACK TO HOME
        </a>
      </div>
    </div>
  );
};

export default NotFound;
