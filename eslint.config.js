import globals from 'globals'

// 面板脚本（src/modules/**/panel.js、extensions/**/panel.js）不是 ESM 模块：它们由
// client/src/views/modules.js 用 `new Function('React','h','ui','call', src)` 求值，
// 依赖的 React/h/ui/call 是注入进来的**只读全局**。以前整类文件被 ignores 掉，于是
// 里面 `toast` 未定义、变量名拼错这类错误要等运行时在主人面板上崩（T1.5 就是这么来的）。
// 现在它们纳入检查：语法/未定义符号照查，注入的四件套按只读全局登记。
const PANEL_FILES = ['src/modules/**/panel.js', 'extensions/**/panel.js']
const PANEL_GLOBALS = {
  React: 'readonly',
  h: 'readonly',
  ui: 'readonly',
  call: 'readonly',
}

// 审计 E1（2026-12-02）：以前 lint 只跑 `eslint src scripts/*.mjs "extensions/**/panel.js"`，
// client/src/**、extensions/**/*.mjs、scripts/*.js、test/** 全在门禁外——JSX 解析错误、
// 测试里的未定义符号都要等运行时才暴露。现在纳入统一规则集：
// · no-empty 放行空 catch（吞错重试/尽力而为的写法在 io 与清理路径是有意为之）；
// · no-undef 保持 error（这正是当年 T1.5 面板崩溃的教训）；
// · no-use-before-define 保持 warn 并只查变量（附录 C：modular-core/models/modules 等
//   依赖异步回调时序的合法前向引用要留给代码审阅，不要直接关规则）。
const BASE_RULES = {
  'no-empty': ['warn', { allowEmptyCatch: true }],
  'no-undef': 'error',
  'no-use-before-define': ['warn', { variables: true, functions: false, classes: false }],
}

const NODE_MODULE_OPTS = {
  ecmaVersion: 'latest',
  sourceType: 'module',
  globals: globals.node,
}

export default [
  {
    ignores: [
      'client/client.js',
      '**/node_modules/**',
    ],
  },
  {
    // 审计整改（#292 review）：src 下的 .mjs 模板也进规则面；
    // panel.js 排除在外——它由下方 PANEL 块管（浏览器注入全局），
    // 不能在这里顺手继承 globals.node 再被合并进面板块。
    files: ['src/**/*.js', 'src/**/*.mjs'],
    ignores: ['src/modules/**/panel.js'],
    languageOptions: NODE_MODULE_OPTS,
    rules: BASE_RULES,
  },
  {
    // src 下的面板脚本：ESM 之外的浏览器侧求值，只保留 node globals 的常用项
    files: PANEL_FILES,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      // 面板脚本的整份源码就是一个函数体：末尾 `return function XPanel() {...}`
      // 是 new Function 的返回值，不是模块级 return。开 globalReturn 才能这么解析。
      parserOptions: { ecmaFeatures: { globalReturn: true } },
      globals: { ...globals.browser, ...PANEL_GLOBALS },
    },
    rules: {
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-undef': 'error',
      'no-use-before-define': 'off',
    },
  },
  {
    files: ['scripts/**/*.mjs', 'scripts/**/*.js'],
    languageOptions: NODE_MODULE_OPTS,
    rules: BASE_RULES,
  },
  {
    // 管理面板前端源码（esbuild 打成 client/client.js）。JSX pragma 是显式 import 的
    // h/Fragment（见 scripts/build-client.mjs 的 jsxFactory 配置），不开 jsx 解析全是
    // "Parsing error: Unexpected token <"。
    files: ['client/src/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: BASE_RULES,
  },
  {
    // core/react.js 的 require('react') 是面板运行时契约：build-client.mjs 用
    // external: ['react'] + factory(require) 把宿主注入的 require 交给它，浏览器
    // 全局表里没有这个符号，单独给这一个文件登记（别扩到整个 client，防止真·Node
    // 残留混进面板包）。
    files: ['client/src/core/react.js'],
    languageOptions: { globals: { require: 'readonly' } },
  },
  {
    // 根测试套件：node:test + node:assert 环境；浏览器全局（document/window）只在
    // 个别用例里以 globalThis 属性形式临时挂载，不登记为 lint 全局。
    files: ['test/**/*.js', 'test/**/*.mjs'],
    languageOptions: NODE_MODULE_OPTS,
    rules: BASE_RULES,
  },
  {
    // 独立扩展（tieba-reader / distill）的模块与测试代码：Node ESM 求值。
    files: ['extensions/**/*.mjs'],
    languageOptions: NODE_MODULE_OPTS,
    rules: BASE_RULES,
  },
]
