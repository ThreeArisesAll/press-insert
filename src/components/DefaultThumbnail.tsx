import React from "react";
import { contentTypeRegistry } from "../utils/contentTypeRegistry";

interface DefaultThumbnailProps {
  contentType: string;
  className?: string;
  iconClassName?: string;
}

export const DefaultThumbnail: React.FC<DefaultThumbnailProps> = ({
  contentType,
  className = "",
  iconClassName = "h-8 w-8",
}) => {
  const def = contentTypeRegistry.get(contentType);
  const IconComponent = def?.icon;

  const iconProps = { className: iconClassName };
  return (
    <div className={`flex items-center justify-center bg-surface-variant text-secondary ${className}`}>
      {IconComponent && <IconComponent {...iconProps} />}
    </div>
  );
};
