import { useEffect } from "react";

const DEFAULT_SITE_URL = "https://press-insert.threeaa.com";
const DEFAULT_OG_IMAGE = "/og-image.png";
const DEFAULT_OG_IMAGE_ALT = "Press Insert text expander desktop application preview";

interface UsePageSeoOptions {
  title: string;
  description: string;
  path: string;
  type?: "website" | "article";
  image?: string;
  imageAlt?: string;
  robots?: string;
  schema?: Record<string, unknown> | Array<Record<string, unknown>>;
}

const getSiteUrl = () => {
  const configuredUrl = import.meta.env.VITE_SITE_URL;
  const normalized = (configuredUrl || DEFAULT_SITE_URL).replace(/\/+$/, "");
  return normalized;
};

export const getAbsoluteUrl = (path: string) => {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getSiteUrl()}${normalizedPath}`;
};

const ensureMetaTag = (selector: string, attributes: Record<string, string>) => {
  let element = document.head.querySelector(selector) as HTMLMetaElement | null;
  if (!element) {
    element = document.createElement("meta");
    Object.entries(attributes).forEach(([key, value]) => {
      element?.setAttribute(key, value);
    });
    document.head.appendChild(element);
  }
  return element;
};

const setMetaByName = (name: string, content: string) => {
  const element = ensureMetaTag(`meta[name="${name}"]`, { name });
  element.setAttribute("content", content);
};

const setMetaByProperty = (property: string, content: string) => {
  const element = ensureMetaTag(`meta[property="${property}"]`, { property });
  element.setAttribute("content", content);
};

const removeMetaByName = (name: string) => {
  const element = document.head.querySelector(`meta[name="${name}"]`);
  if (element) {
    element.remove();
  }
};

const setCanonical = (href: string) => {
  let canonical = document.head.querySelector("link[rel='canonical']") as HTMLLinkElement | null;
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.setAttribute("rel", "canonical");
    document.head.appendChild(canonical);
  }
  canonical.setAttribute("href", href);
};

const removeManagedSchemaScripts = () => {
  document
    .querySelectorAll<HTMLScriptElement>(
      'script[type="application/ld+json"][data-managed-seo="true"]'
    )
    .forEach((node) => node.remove());
};

const setSchema = (schema?: Record<string, unknown> | Array<Record<string, unknown>>) => {
  removeManagedSchemaScripts();
  if (!schema) {
    return;
  }

  const payloads = Array.isArray(schema) ? schema : [schema];
  payloads.forEach((payload) => {
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.setAttribute("data-managed-seo", "true");
    script.text = JSON.stringify(payload);
    document.head.appendChild(script);
  });
};

export const usePageSeo = ({
  title,
  description,
  path,
  type = "website",
  image = DEFAULT_OG_IMAGE,
  imageAlt = DEFAULT_OG_IMAGE_ALT,
  robots = "index, follow",
  schema,
}: UsePageSeoOptions) => {
  useEffect(() => {
    const canonicalUrl = getAbsoluteUrl(path);
    const ogImageUrl = image.startsWith("http") ? image : getAbsoluteUrl(image);
    const fullTitle = title.includes("Press Insert") ? title : `${title} | Press Insert`;

    document.title = fullTitle;
    setCanonical(canonicalUrl);

    setMetaByName("description", description);
    setMetaByName("robots", robots);
    removeMetaByName("keywords");

    setMetaByProperty("og:title", fullTitle);
    setMetaByProperty("og:description", description);
    setMetaByProperty("og:type", type);
    setMetaByProperty("og:url", canonicalUrl);
    setMetaByProperty("og:image", ogImageUrl);
    setMetaByProperty("og:image:alt", imageAlt);

    setMetaByName("twitter:card", "summary_large_image");
    setMetaByName("twitter:title", fullTitle);
    setMetaByName("twitter:description", description);
    setMetaByName("twitter:image", ogImageUrl);
    setMetaByName("twitter:image:alt", imageAlt);

    setSchema(schema);
  }, [description, image, imageAlt, path, robots, schema, title, type]);
};
