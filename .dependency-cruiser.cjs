/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "domain-no-infra",
      comment:
        "packages/domain must remain pure and must not depend on frameworks, infra, Node builtins, application, persistence, platform adapters, UI, or apps.",
      severity: "error",
      from: {
        path: "^packages/domain/src/",
      },
      to: {
        path: [
          "(^|/)node_modules/(hono|@hono/|mongoose|electron|vite|react|react-dom|openrouter)",
          "^node:",
          "^packages/(application|persistence|platform-[^/]+|ui)/",
          "^apps/",
        ],
      },
    },
    {
      name: "domain-no-infra",
      comment:
        "packages/domain must remain pure and must not depend on Node builtins (resolved without node: prefix).",
      severity: "error",
      from: {
        path: "^packages/domain/src/",
      },
      to: {
        dependencyTypes: ["core"],
      },
    },
    {
      name: "application-no-frameworks",
      comment:
        "packages/application must not depend on frameworks, Node builtins, persistence, platform adapters, UI, or apps.",
      severity: "error",
      from: {
        path: "^packages/application/src/",
      },
      to: {
        path: [
          "(^|/)node_modules/(hono|@hono/|mongoose|electron|vite|react|react-dom)",
          "^node:",
          "^packages/(persistence|platform-[^/]+|ui)/",
          "^apps/",
        ],
      },
    },
    {
      name: "application-no-frameworks",
      comment:
        "packages/application must not depend on Node builtins (resolved without node: prefix).",
      severity: "error",
      from: {
        path: "^packages/application/src/",
      },
      to: {
        dependencyTypes: ["core"],
      },
    },
    {
      name: "contracts-pure-zod",
      comment:
        "packages/contracts may only import relative modules within packages/contracts or zod.",
      severity: "error",
      from: {
        path: "^packages/contracts/src/",
      },
      to: {
        pathNot: ["^packages/contracts/src/", "(^|/)node_modules/zod(/|$)"],
      },
    },
    {
      name: "web-ui-no-backend-or-secrets",
      comment:
        "apps/web and packages/ui must not import backend, DB, secret-bearing, or Electron modules.",
      severity: "error",
      from: {
        path: "^(apps/web|packages/ui)/src/",
      },
      to: {
        path: [
          "(^|/)node_modules/(mongoose|openrouter|electron)",
          "^packages/(persistence|platform-desktop)/",
          "^apps/api/",
        ],
      },
    },
    {
      name: "reader-sync-no-electron-db",
      comment:
        "packages/reader-{core,epub,pdf,text} and packages/sync-core must not depend on Electron, Mongoose, persistence, or Hono.",
      severity: "error",
      from: {
        path: "^packages/(reader-core|reader-epub|reader-pdf|reader-text|sync-core)/src/",
      },
      to: {
        path: ["(^|/)node_modules/(electron|mongoose|hono|@hono/)", "^packages/persistence/"],
      },
    },
    {
      name: "no-packages-importing-apps",
      comment: "Workspace packages must never import from apps/.",
      severity: "error",
      from: {
        path: "^packages/",
      },
      to: {
        path: "^apps/",
      },
    },
    {
      name: "no-cycles",
      comment: "Zero circular dependencies across apps/* and packages/*.",
      severity: "error",
      from: {
        path: "^(apps|packages)/",
      },
      to: {
        circular: true,
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    exclude: {
      path: "(^|/)(dist|\\.turbo|coverage)(/|$)",
    },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      mainFields: ["module", "main", "types", "typings"],
    },
  },
};
