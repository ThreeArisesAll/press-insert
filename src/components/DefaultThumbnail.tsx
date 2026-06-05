import React from "react";
import { Image, Video, Audio, Link } from "./icons";

type DefaultThumbnailContentType = "image" | "video" | "audio" | "url";

interface DefaultThumbnailProps {
  contentType: DefaultThumbnailContentType;
  className?: string;
  iconClassName?: string;
}

export const DefaultThumbnail: React.FC<DefaultThumbnailProps> = ({
  contentType,
  className = "",
  iconClassName = "h-8 w-8",
}) => {
  const iconProps = { className: iconClassName };
  return (
    <div className={`flex items-center justify-center bg-surface-variant text-secondary ${className}`}>
      {contentType === "image" && <Image {...iconProps} />}
      {contentType === "video" && <Video {...iconProps} />}
      {contentType === "audio" && <Audio {...iconProps} />}
      {contentType === "url" && <Link {...iconProps} />}
    </div>
  );
};
