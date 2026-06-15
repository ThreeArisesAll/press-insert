import packageJson from "../../package.json";

export const APP_VERSION = packageJson.version;
export const APP_VERSION_LABEL = `v${APP_VERSION}`;
// Is this a Beta build? Convention: semver prerelease segment (containing `-`) = Beta,
// e.g. `1.2.24-1` / `1.2.24-2`; stable builds have no `-`, e.g. `1.2.23` / `1.2.24`.
// Used for UI conditional rendering — Beta label only appears on Beta builds.
export const IS_BETA_BUILD = APP_VERSION.includes("-");
