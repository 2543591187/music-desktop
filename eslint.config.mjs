/* ESLint 门禁（#4，2026-11-21）：npm run lint
   lint 主进程/预加载 CommonJS 文件 + 渲染层 app.js（2026-12-29 起从 index.html 外置）。
   基线规则：未定义变量 / 未使用变量 / 重复键 / 不可达代码 —— 全为 error。 */
import globals from "globals";

export default [
  {
    files: ["main.js", "preload.js", "mini-preload.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { vars: "all", args: "none", caughtErrors: "none" }],
      "no-dupe-keys": "error",
      "no-unreachable": "error",
    },
  },
  {
    files: ["app.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: { ...globals.browser },
    },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { vars: "all", args: "none", caughtErrors: "none" }],
      "no-dupe-keys": "error",
      "no-unreachable": "error",
    },
  },
];
