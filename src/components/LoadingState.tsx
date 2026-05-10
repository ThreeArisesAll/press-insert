import React from "react";
import { useI18n } from "../i18n";

export interface LoadingStateProps {
  type?: "spinner" | "skeleton" | "dots";
  message?: string;
  size?: "sm" | "md" | "lg";
}

/**
 * LoadingState Component
 * Displays loading state with various loading animation styles
 */
export const LoadingState: React.FC<LoadingStateProps> = ({
  type = "spinner",
  message,
  size = "md",
}) => {
  const { t } = useI18n();
  const resolvedMessage = message ?? t("loading.spinner");
  const sizeClasses = {
    sm: "w-12 h-12",
    md: "w-16 h-16",
    lg: "w-24 h-24",
  };

  const spinnerSizeClasses = {
    sm: "w-8 h-8 border-2",
    md: "w-12 h-12 border-3",
    lg: "w-16 h-16 border-4",
  };

  const renderSpinner = () => (
    <div className="flex flex-col items-center justify-center p-8">
      <div
        className={`${spinnerSizeClasses[size]} rounded-full border-foreground-variant border-t-secondary animate-spin`}
        style={{
          animation: "spin 1s linear infinite",
        }}
      />
      {resolvedMessage && <p className="mt-4 text-foreground-variant text-sm">{resolvedMessage}</p>}
    </div>
  );

  const renderSkeleton = () => (
    <div className="space-y-4 p-3">
      {/* Title skeleton */}
      <div className="h-6 bg-surface-variant rounded-lg w-1/3 animate-pulse" />
      {/* Content item skeleton */}
      {[...Array(5)].map((_, i) => (
        <div
          key={i}
          className="h-20 bg-surface-variant rounded-xl animate-pulse"
          style={{
            animationDelay: `${i * 0.1}s`,
          }}
        />
      ))}
    </div>
  );

  const renderDots = () => (
    <div className="flex flex-col items-center justify-center p-8">
      <div className="flex gap-2">
        {[...Array(3)].map((_, i) => (
          <div
            key={i}
            className="w-3 h-3 bg-secondary rounded-full animate-pulse"
            style={{
              animationDelay: `${i * 0.2}s`,
            }}
          />
        ))}
      </div>
      {resolvedMessage && <p className="mt-4 text-foreground-variant text-sm">{resolvedMessage}</p>}
    </div>
  );

  switch (type) {
    case "spinner":
      return renderSpinner();
    case "skeleton":
      return renderSkeleton();
    case "dots":
      return renderDots();
    default:
      return renderSpinner();
  }
};

/**
 * Content Item Skeleton Screen
 * Loading placeholder for content list
 */
export const ContentItemSkeleton: React.FC = () => (
  <div className="flex items-center gap-4 p-3 bg-surface rounded-xl animate-pulse">
    <div className="w-12 h-12 bg-surface-variant rounded-lg flex-shrink-0" />
    <div className="flex-1 space-y-2">
      <div className="h-4 bg-surface-variant rounded w-3/4" />
      <div className="h-3 bg-surface-variant rounded w-1/2" />
    </div>
  </div>
);

/**
 * Library Item Skeleton Screen
 * Loading placeholder for library list
 */
export const LibraryItemSkeleton: React.FC = () => (
  <div className="h-10 px-4 bg-surface rounded-xl animate-pulse min-w-[100px]" />
);
