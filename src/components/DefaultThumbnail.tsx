import React from "react";
import { CONTENT_TYPE } from "../constants/contentType";
import { Image, Video, Audio, Link } from "./icons";

type DefaultThumbnailContentType =
  | typeof CONTENT_TYPE.IMAGE
  | typeof CONTENT_TYPE.VIDEO
  | typeof CONTENT_TYPE.AUDIO
  | typeof CONTENT_TYPE.URL;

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
      {contentType === CONTENT_TYPE.IMAGE && <Image {...iconProps} />}
      {contentType === CONTENT_TYPE.VIDEO && <Video {...iconProps} />}
      {contentType === CONTENT_TYPE.AUDIO && <Audio {...iconProps} />}
      {contentType === CONTENT_TYPE.URL && <Link {...iconProps} />}
    </div>
  );
};
