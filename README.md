# omp-switch

> 面向 [pi](https://pi.dev)、[omp（Oh My Pi）](https://omp.sh) 与 [OpenCode](https://opencode.ai) 三款 CLI 编码 Agent 的可视化配置管理器。

`omp-switch` 是一个跨平台桌面应用，把各 Agent 散落在配置目录下的供应商、默认模型、全局配置、
Skills、MCP、会话等集中到一个界面里管理，免去手动编辑 JSON / YAML / TOML 的麻烦。
所有写回都会**原样保留未知字段与注释**，不会破坏 CLI 自己维护的其它设置，也不会碰各 CLI 的登录凭据。

## ✨ 功能特性

- **多 Agent 管理** — 在同一界面切换管理 pi、omp 与 OpenCode，各自的配置文件路径自动探测；
  主界面顶部 Agent 的显示、隐藏与顺序可在设置页调整（支持拖拽排序）。
- **供应商（Providers）** — 增删改查各供应商与模型：pi 的 `models.json`、omp 的 `models.yml`、
  OpenCode 的 `opencode.json(c)`；可按 API 类型配置 baseURL，支持拉取远程模型列表，
  也可把一个供应商**复制到任意其它 Agent**（重名自动加后缀，官网映射一并迁移）；
  模型层级支持上下文/输出上限、reasoning、输入类型、成本与各家思考档位配置。
- **模型切换（Switch）**
  - pi：设置默认模型与默认思考等级（单角色）。
  - omp：管理 `modelRoles` 多角色（default / smol / slow / plan / vision / commit / task /
    advisor / tiny / memory 等，含按模型种类选型的 image / web / speech / dictation / judge），
    支持一键批量分配；思考等级支持 `persistent` 与 `auto`（omp 特有）。
  - OpenCode：设置顶层默认模型（`provider/model`）。
- **全局配置** — schema 驱动的可视化表单，只收常用、稳定的项（pi 37 项 / omp 74 项 /
  OpenCode 5 项），其余字段走「原始编辑」；表单刻意不追求全量覆盖，避免 CLI 更新时频繁跟随变更。
- **OMP Profile** — 本机存在命名 profile（`~/.omp/profiles/<name>/agent`）时可在设置页切换，
  供应商、模型角色、Skills、MCP、会话会一起指向该 profile 的目录。
- **Skills** — 从 GitHub 仓库或 [skills.sh](https://skills.sh) 浏览、安装、卸载技能；
  中央仓库统一存放，按需以**软链接**（省空间、实时生效）或**文件复制**分发到各 Agent。
- **Pi 插件（Packages）** — 管理 Pi 全局 npm / Git / 本地 Package；支持启停、更新、卸载，
  并检查自动发现的本地扩展（仅 pi）。
- **MCP** — 中央库统一管理 MCP Server 定义与启用状态，同步写入各 Agent 的 `mcp.json`（当前支持 pi / omp；
  OpenCode 的 MCP 在其配置文件内，暂未接入集中管理）。
- **会话（Sessions）** — 浏览、搜索、删除 pi / omp 会话；自动汇总多个会话根目录
  （CLI 默认目录、omp 命名 profile 目录、`PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR`
  环境变量、pi `settings.json` 里的 `sessionDir`、以及手动添加的目录），内置结构化阅读与 Monaco 原文查看。
- **规则文件** — 按 Agent 编辑全局规则（pi / OpenCode 的 `AGENTS.md`，omp 另含 `RULES.md`）。
- **原始配置编辑** — 内嵌 Monaco 编辑器直接编辑配置文件，保存前做语法校验并自动生成 `.bak` 备份。
- **配置备份** — 一键把各 Agent 的模型/默认模型配置与本应用配置打包为 zip 导出，换机器时一键恢复
  （恢复前自动备份当前文件）。
- **系统托盘** — 托盘菜单快速切换任意 Agent 当前角色的默认模型。
- **主题与体验** — 浅色 / 深色 / 跟随系统；可配置关闭窗口行为（询问 / 最小化到托盘 / 直接退出）；
  设置页可查看各 CLI 的本地与最新版本状态并复制安装/升级命令。

## 📁 Agent 配置路径

| Agent    | 供应商 / 模型配置                            | 默认模型配置                |
| -------- | -------------------------------------------- | --------------------------- |
| pi       | `~/.pi/agent/models.json`                    | `~/.pi/agent/settings.json` |
| omp      | `~/.omp/agent/models.yml`                    | `~/.omp/agent/config.yml`   |
| OpenCode | `~/.config/opencode/opencode.json`（同文件） | 同左（顶层 `model` 字段）   |

- omp 命名 profile 下路径为 `~/.omp/profiles/<name>/agent/`；根目录名可用 `PI_CONFIG_DIR` 覆盖。
- OpenCode 已存在 `opencode.jsonc` 时优先读写它；根目录可用环境变量 `OPENCODE_CONFIG_DIR` 覆盖。
- 本应用只读写上述配置文件，**不读取或改写任何登录凭据**（如 pi 的 `auth.json`）。

## 🖥️ 环境要求

- **Node.js** ≥ 22.13，pnpm 12
- **操作系统**：Windows / macOS / Linux
- 需要另行安装你要管理的 CLI：[pi](https://pi.dev)、[omp](https://omp.sh) 和/或
  [OpenCode](https://opencode.ai)。本应用不会替你安装 CLI。

## 🚀 快速开始

```bash
# 克隆仓库
git clone https://github.com/ddz12123/omp-switch.git
cd omp-switch

# 安装依赖
pnpm install --frozen-lockfile

# 启动开发环境
pnpm run dev
```

## 📦 构建打包

```bash
# Windows
pnpm run build:win

# macOS
pnpm run build:mac

# Linux
pnpm run build:linux
```

产物输出到 `dist/`。打包相关配置见 [`electron-builder.yml`](./electron-builder.yml)。

## 🛠️ 开发脚本

| 命令                 | 说明                                  |
| -------------------- | ------------------------------------- |
| `pnpm run dev`       | 启动 electron-vite 开发模式（热重载） |
| `pnpm run lint`      | ESLint 检查                           |
| `pnpm run typecheck` | 类型检查（主进程 + 渲染进程）         |
| `pnpm run format`    | Prettier 格式化                       |
| `pnpm run build`     | 类型检查 + 构建                       |

## 🧩 技术栈

- **框架**：Electron + [electron-vite](https://electron-vite.org)
- **UI**：React 19 + TypeScript + [shadcn/ui](https://ui.shadcn.com) + Tailwind CSS 4
- **状态**：Zustand
- **编辑器**：Monaco Editor
- **提示**：Sonner
- **配置解析**：`yaml`（omp 的 YAML 配置保真写回）、`jsonc-parser`（OpenCode 配置保真编辑）

## 📁 项目结构

```
src/
├── main/            # 主进程：配置读写、IPC、托盘
│   ├── agents/      # pi / omp / opencode 适配器（路径探测、读写、格式保真）
│   ├── lib/         # 点路径遍历、原子写等公共工具
│   ├── appConfig.ts # 应用自身配置
│   ├── sessions.ts  # 会话根目录探测与会话读写
│   ├── piPlugins.ts # Pi Packages 与本地扩展管理
│   ├── mcp.ts       # MCP 中央库与各 Agent 同步
│   └── ipc.ts       # IPC 通道注册
├── preload/         # 预加载：contextBridge 白名单
├── renderer/        # 渲染进程：React 界面
│   └── src/pages/   # Providers / Switch / Config / Skills / MCP / Sessions / Settings 等
└── shared/          # 主/渲染共享的类型与工具
```

## 🔖 配置项对齐

「全局配置」页的表单由 `src/main/agents/configSchema.ts` 写死驱动，刻意**只收常用、稳定的项、不做运行时动态拉取**：
表单字段越少，CLI 更新时要重新核对的面就越小。当前基线（2026-12 核对）：

- pi：@earendil-works/pi-coding-agent 1.10.0，表单 37 项；
  权威来源为包内 `schemas/settings.schema.json`（与 <https://pi.dev/schemas/settings.schema.json> 一致）。
- omp：@oh-my-pi/pi-coding-agent 19.6.1，表单 74 项；
  权威清单用 `omp config list --json`（698 键，含 type / 默认值 / 描述），枚举取值对照其分发包内注册表定义。
- OpenCode：@opencode/cli 2.5.1，表单 5 项；
  权威来源是其配置 schema（<https://opencode.ai/config.json>）的顶层字段。

升级任一 CLI 后按下面的步骤手工对齐：

1. 用上面对应的权威来源重新导出清单（新版本可能改名/删除/新增键）。
2. 对照表单：已消失的键从表里删掉（继续写只会落一个不生效的死配置）；
   类型变了（例如布尔改枚举）、枚举增减了选项的，同步改字段类型与选项；
   新增的键只有在属于常用项时才补进表单，其余留在「原始编辑」可见即可。
3. `pnpm run check` 通过后发布。

## 🔒 数据与隐私

- 所有配置都读写你**本机**的各 Agent 配置目录，不上传任何数据；不读取、不改写任何登录凭据文件。
- 写入前经全局串行锁 + 原子替换，并自动生成 `.bak` 备份；写回时保留未知字段与注释格式。

## 🤝 贡献

欢迎提交 Issue 与 Pull Request。提交前请确保通过：

```bash
pnpm run lint
pnpm run typecheck
```

## 📄 许可证

[MIT](./LICENSE)
