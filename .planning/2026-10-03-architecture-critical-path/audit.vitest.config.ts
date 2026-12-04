import config from "../../vitest.config";

export default {
  ...config,
  test: {
    ...config.test,
    include: [".planning/2026-10-03-architecture-critical-path/settings-crosswriter.audit.test.tsx"],
  },
};
