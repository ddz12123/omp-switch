/**
 * 主进程 / 渲染进程共享的领域类型。
 * Provider / ModelDef 均带索引签名：未知字段原样保留，写回时不丢数据。
 */

export type AgentId = 'pi' | 'omp' | 'opencode'

export const AGENT_IDS: AgentId[] = ['pi', 'omp', 'opencode']

/** OpenCode 自定义供应商支持的 AI SDK 包（表单下拉候选，也是 app api 字段直通 npm 的白名单） */
export const OPENCODE_NPM_PACKAGES = [
  '@ai-sdk/openai',
  '@ai-sdk/openai-compatible',
  '@ai-sdk/anthropic',
  '@ai-sdk/amazon-bedrock',
  '@ai-sdk/google',
  '@ai-sdk/google-vertex',
  '@ai-sdk/azure',
  '@ai-sdk/mistral',
  '@ai-sdk/deepseek',
  '@ai-sdk/groq',
  '@ai-sdk/xai',
  '@ai-sdk/cohere',
  '@openrouter/ai-sdk-provider'
] as const

export interface ModelCost {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  [key: string]: unknown
}

/**
 * pi models.json 的每模型思考档位映射：档位 → 发送给供应商的值。
 * 字符串 = 实际发送值；null = 隐藏该档（不可用）；缺省 = 沿用官方默认。
 * xhigh / max 只有在映射为字符串时才会出现在可选档位里。
 */
export interface ModelThinkingLevelMap {
  off?: string | null
  minimal?: string | null
  low?: string | null
  medium?: string | null
  high?: string | null
  xhigh?: string | null
  max?: string | null
  [key: string]: string | null | undefined
}

/** omp 每模型思考档位（models.yml 的 thinking 段） */
export type OmpThinkingMode =
  'effort' | 'budget' | 'google-level' | 'anthropic-adaptive' | 'anthropic-budget-effort'

export type OmpThinkingEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/**
 * omp 的每模型思考配置：
 * - mode 必填（仅当配置了 thinking）
 * - efforts 是可用档位（不放进来的档位即不可用）
 * - effortMap 把档位映射成实际发给供应商的值
 * - levels / minLevel / maxLevel 是旧版写法，官方会归一化到 efforts
 */
export interface OmpThinkingConfig {
  mode: OmpThinkingMode
  efforts?: OmpThinkingEffort[]
  defaultLevel?: OmpThinkingEffort
  effortMap?: Partial<Record<OmpThinkingEffort, string>>
  supportsDisplay?: boolean
  requiresEffort?: boolean
  levels?: OmpThinkingEffort[]
  minLevel?: OmpThinkingEffort
  maxLevel?: OmpThinkingEffort
  [key: string]: unknown
}

export interface ModelDef {
  id: string
  name?: string
  reasoning?: boolean
  /** pi：每模型思考档位映射 */
  thinkingLevelMap?: ModelThinkingLevelMap
  /** omp：每模型思考档位配置 */
  thinking?: OmpThinkingConfig
  input?: string[]
  contextWindow?: number
  maxTokens?: number
  cost?: ModelCost
  [key: string]: unknown
}

export interface Provider {
  api?: string
  baseUrl?: string
  apiKey?: string
  /** omp 特有 */
  authHeader?: boolean
  /** omp 特有 */
  disableStrictTools?: boolean
  models?: ModelDef[]
  [key: string]: unknown
}

export type ProviderMap = Record<string, Provider>

/**
 * 归一化的模型切换状态。
 * - omp: config.yml 的 modelRoles，多角色
 * - pi:  settings.json 的 defaultProvider/defaultModel/defaultThinkingLevel，
 *        归一为只有 default 一个角色的特例
 */
export interface RoleAssignment {
  /** provider 为空串表示原始值无法解析，model 存放原文，写回时原样输出 */
  provider: string
  model: string
  effort?: string
}

export interface SwitchState {
  roles: Record<string, RoleAssignment>
}

/** 模型下拉的单个候选项（provider/model 组合），供角色行与一键设置弹框共用 */
export interface ModelOption {
  /** provider/model（无 provider 时为原文），同时作为 Select value */
  key: string
  label: string
  assignment: Pick<RoleAssignment, 'provider' | 'model'>
}

export interface AgentStatus {
  id: AgentId
  label: string
  /** 配置文件是否存在（providers 或 switch 任一存在即视为已安装） */
  installed: boolean
  providersPath: string
  switchPath: string
  /** 全局 MCP 配置文件路径（mcpServers 容器，设置页展示用） */
  mcpPath: string
  /** 是否支持多角色（omp true / pi false） */
  multiRole: boolean
  /** omp 当前激活的 profile 名（空串 = 默认 profile），pi 为空串 */
  profile?: string
}

/** 本地 CLI（pi/omp）版本检测结果，用于设置页「本地环境检查」 */
export interface CliVersionInfo {
  id: AgentId
  label: string
  /** 是否检测到本地已安装（能执行 <cli> --version 取到版本） */
  installed: boolean
  /** 本地当前版本（未安装时为空串） */
  current: string
  /** npm registry 上的最新版本（拉取失败时为空串） */
  latest: string
  /** latest 高于 current，存在可升级的新版本 */
  hasUpdate: boolean
  /** 安装 / 重装命令（常驻提供，任选其一在终端执行） */
  installCommands: string[]
  /** 升级命令（可能有多种方式，任选其一在终端执行；供用户复制自行升级） */
  upgradeCommands: string[]
  /** 拉取最新版本时的错误信息（失败时有） */
  error?: string
}

/** 原始配置文件的类别：供应商文件 / 切换（角色映射）文件 */
export type ConfigFileKind = 'providers' | 'switch'

/** 原始配置文件读取结果 */
export interface RawConfigFile {
  path: string
  content: string
}

/** 全局规则文件的类别：context = 开场注入上下文；sticky = 始终生效（长会话也保留） */
export type RuleFileKind = 'context' | 'sticky'

/** 适配器声明的规则文件（静态部分） */
export interface RuleFileSpec {
  /** 文件名（AGENTS.md / RULES.md），也是写入时的定位键 */
  name: string
  /** 绝对路径 */
  path: string
  kind: RuleFileKind
}

/** 规则文件读取结果（含运行时状态） */
export interface RuleFileInfo extends RuleFileSpec {
  /** 文件当前是否存在 */
  exists: boolean
  /** 文件内容，不存在时为空串 */
  content: string
}

/** 配置字段类型：驱动表单渲染 */
export type ConfigFieldType =
  'string' | 'number' | 'boolean' | 'select' | 'secret' | 'array' | 'path'

/** 单个配置字段声明（schema 驱动，新增字段只改数据） */
export interface ConfigFieldDef {
  /** 配置键，支持点路径（如 tools.approvalMode） */
  key: string
  type: ConfigFieldType
  /** 展示名 */
  label: string
  /** 说明文案 */
  desc?: string
  /** select 类型可选项 */
  options?: string[]
  /**
   * select 显示项 → 实际写入值。用于官方类型为「boolean | "auto"」这类混合类型的字段：
   * 下拉里显示可读文案，落盘时写回布尔/数字/字符串的真实类型。
   * 未配置时，选中项按字符串写入。
   */
  valueMap?: Record<string, unknown>
  /** select 类型是否允许输入 options 之外的自定义值 */
  allowCustom?: boolean
  /** 空值时占位提示 */
  placeholder?: string
  /** number 类型的取值下界；与上游 schema 的约束一致时填写（如 pi compaction 类字段最小 0） */
  min?: number
  /** number 输入框步长；整数类字段设 1 */
  step?: number
  /** 依赖的父字段 key：父字段为 true 时才允许配置（如 shellPath 依赖 bash.enabled） */
  enabledWhen?: string
}

/** 配置字段分组 */
export interface ConfigFieldGroup {
  id: string
  label: string
  desc?: string
  fields: ConfigFieldDef[]
}

/** 配置字段读取结果：文件路径 + 字段清单 + 当前值（按 key） */
export interface ConfigFieldsResult {
  path: string
  schema: ConfigFieldGroup[]
  values: Record<string, unknown>
}

/** Skills 同步方式：软链接（省空间、实时同步）/ 文件复制（兼容性最好） */
export type SkillSyncMode = 'symlink' | 'copy'

/** 用户添加的技能仓库 */
export interface SkillRepo {
  /** owner/name */
  repo: string
  /** 缺省用仓库默认分支 */
  branch?: string
}

/** Skills 设置（存本应用 config.json），dir 缺省 = <配置目录>/skills */
export interface SkillsConfig {
  dir?: string
  syncMode?: SkillSyncMode
  repos?: SkillRepo[]
}

/** 中央仓库里一个已安装技能 */
export interface SkillInfo {
  /** 存储目录名（唯一标识） */
  dir: string
  /** SKILL.md frontmatter 的 name（缺失时用目录名） */
  name: string
  description?: string
  /** 来源仓库（owner/repo），手工放入的技能没有 */
  repo?: string
  /** 来源分支（用于拼查看链接/更新检测，老数据可能缺失） */
  branch?: string
  /** 技能在来源仓库内的路径（根目录技能为空串；老数据可能缺失） */
  path?: string
  /** 已同步到哪些 Agent */
  agents: AgentId[]
}

export interface SkillsListResult {
  /** 当前技能存储目录（解析后的绝对路径） */
  dir: string
  skills: SkillInfo[]
}

/** 远程仓库里发现的技能 */
export interface RemoteSkillInfo {
  /** 仓库内路径（根目录技能为空串） */
  path: string
  name: string
  description?: string
}

export interface RemoteSkillsResult {
  /** 归一化后的 owner/repo */
  repo: string
  branch: string
  skills: RemoteSkillInfo[]
}

/** skills.sh 公共注册表搜索结果里的单个技能 */
export interface SkillsShSkill {
  /** 技能目录名（仓库内的文件夹名） */
  skillId: string
  /** 展示名 */
  name: string
  /** 来源，GitHub 仓库为 owner/repo；也可能是域名等非 GitHub 来源 */
  source: string
  /** skills.sh 统计的安装量 */
  installs: number
}

/** Pi 原生 Package 的来源类型。 */
export type PiPluginSourceKind = 'npm' | 'git' | 'local'

/** Package 资源加载状态；custom 表示用户配置了精细资源过滤。 */
export type PiPluginLoadState = 'enabled' | 'disabled' | 'custom'

/** Pi Package 可声明的四类资源。 */
export interface PiPluginResources {
  extensions: string[]
  skills: string[]
  prompts: string[]
  themes: string[]
}

/** 单个 Package 的更新状态。 */
export type PiPluginUpdateState =
  'unknown' | 'current' | 'available' | 'pinned' | 'unsupported' | 'error'

/** npm Registry 返回的可安装 Pi Package 搜索结果。 */
export interface PiPluginSearchItem {
  name: string
  version: string
  description?: string
  publisher?: string
  license?: string
  updatedAt?: string
  weeklyDownloads: number
  homepage?: string
  repository?: string
}

export interface PiPluginSearchResult {
  items: PiPluginSearchItem[]
  total: number
}

/** settings.json 中一个已配置的 Pi Package 及其本地元数据。 */
export interface PiPluginInfo {
  source: string
  sourceKind: PiPluginSourceKind
  loadState: PiPluginLoadState
  pinned: boolean
  installed: boolean
  installedPath?: string
  name: string
  version?: string
  latestVersion?: string
  description?: string
  author?: string
  license?: string
  homepage?: string
  repository?: string
  resources: PiPluginResources
  updateState: PiPluginUpdateState
  updateError?: string
}

/** 自动发现目录或 settings.extensions 中的本地扩展。 */
export interface PiLocalExtensionInfo {
  path: string
  name: string
  origin: 'auto' | 'settings'
  valid: boolean
  entryPath?: string
  issue?: string
}

/** Pi 插件页的完整读取结果。 */
export interface PiPluginsListResult {
  settingsPath: string
  agentDir: string
  cliInstalled: boolean
  plugins: PiPluginInfo[]
  localExtensions: PiLocalExtensionInfo[]
  warnings: string[]
}

export type PiPluginOperationKind = 'install' | 'update' | 'update-all' | 'remove' | 'toggle'

/** 主进程执行 Pi 包管理命令时推送的进度。 */
export interface PiPluginOperationEvent {
  kind: PiPluginOperationKind
  source?: string
  status: 'started' | 'output' | 'completed' | 'failed'
  message: string
  stream?: 'stdout' | 'stderr'
}

/** OMP 原生支持的 MCP 传输类型。 */
export type McpTransport = 'stdio' | 'http' | 'sse'

/** OMP MCP JSON-RPC request id 的生成格式。 */
export type McpRequestIdFormat = 'string' | 'number'

/**
 * MCP 服务器定义：覆盖 OMP 的常用字段，同时允许扩展字段原样透传。
 * stdio 使用 command/args/cwd/env；http/sse 使用 url/headers。
 */
export interface McpServerConfig {
  type?: McpTransport
  enabled?: boolean
  timeout?: number
  requestIdFormat?: McpRequestIdFormat
  command?: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  auth?: unknown
  oauth?: unknown
  [key: string]: unknown
}

/** 中央库里一个 MCP 服务器及其启用状态。 */
export interface McpServerInfo {
  name: string
  config: McpServerConfig
  /** 当前实际启用的 Agent；OMP 会综合 enabledServers / disabledServers / server.enabled。 */
  agents: AgentId[]
}

/** 某个 Agent 的 mcp.json 无法读取或解析时的局部错误。 */
export interface McpTargetError {
  agentId: AgentId
  label: string
  path: string
  message: string
}

/** 直接写在 Agent mcp.json 里、不在中央库的服务器（列表页可见、可一键收编） */
export interface McpUnmanagedServer {
  name: string
  /** 首个拥有该服务器的 Agent 配置内容（收编时写入中央库） */
  config: McpServerConfig
  agents: AgentId[]
}

/** MCP 列表和各 Agent 配置的独立读取错误。 */
export interface McpListResult {
  servers: McpServerInfo[]
  targetErrors: McpTargetError[]
  /** 未纳管的服务器（仅存在于 agent mcp.json） */
  unmanaged: McpUnmanagedServer[]
}

/** MCP 保存/删除结果：warnings 为被跳过的损坏目标说明 */
export interface McpWriteResult {
  warnings: string[]
}

/** 新增/编辑 MCP 定义及其目标 Agent 的单次事务提交参数。 */
export interface McpSaveRequest {
  originalName: string | null
  name: string
  config: McpServerConfig
  agents: AgentId[]
}

/** 应用外观主题 */
export type Theme = 'light' | 'dark' | 'system'

/** 关闭主窗口行为偏好：每次询问 / 最小化到托盘 / 直接退出 */
export type CloseBehavior = 'ask' | 'minimize' | 'quit'

/** 主界面 Agent 的显示设置：顺序 + 隐藏项 */
/** 本机已存在的一个 omp 命名 profile（~/.omp/profiles/<name>/agent） */
export interface OmpProfileInfo {
  /** profile 名（目录名） */
  name: string
  /** 该 profile 的 agent 目录绝对路径 */
  agentDir: string
  /** 展示名，缺省同 name */
  label: string
}

export interface AgentDisplayConfig {
  order?: AgentId[]
  hidden?: AgentId[]
}

/**
 * 本应用自身的配置，存 ~/.omp-switch/config.json。
 * 与 CLI 的配置文件分离；未知字段原样保留，向后兼容。
 */
export interface AppConfig {
  theme?: Theme
  closeBehavior?: CloseBehavior
  /** 供应商官网映射，key 为 "agent/供应商名" */
  websites?: Record<string, string>
  /** 主界面 Agent 显示与顺序 */
  agents?: AgentDisplayConfig
  /** omp 激活的命名 profile（空串/缺省 = 默认 ~/.omp/agent） */
  ompProfile?: string
  /** Skills 存储与同步设置 */
  skills?: SkillsConfig
  /** 会话管理设置（用户手动添加的会话根目录） */
  sessions?: SessionsConfig
  [key: string]: unknown
}

export type AppConfigStatus = 'ok' | 'missing' | 'invalid'

export interface AppConfigResult {
  status: AppConfigStatus
  path: string
  config: AppConfig
  /** status=invalid 时的 JSON 解析或结构错误。 */
  error?: string
  /** 是否存在校验通过的 `<config>.bak`。 */
  backupAvailable?: boolean
  backupPath?: string
  /** 备份文件存在但同样损坏时的错误。 */
  backupError?: string
}

/** 会话管理设置 */
export interface SessionsConfig {
  /** 用户在 omp-switch 内手动添加的会话根目录（绝对路径），追加到自动探测结果之后 */
  customDirs?: string[]
}

/**
 * 会话根目录来源：
 * - omp-default / pi-default：CLI 默认 home 下的 sessions 目录
 * - env-agent-dir：PI_CODING_AGENT_DIR 指向的 home 下的 sessions
 * - env-session-dir：PI_CODING_AGENT_SESSION_DIR 直接指向的会话目录
 * - config-session-dir：CLI 配置文件（pi settings.json / omp config.yml）里的 sessionDir
 * - custom：用户在 omp-switch 里手动添加的目录
 */
export type SessionRootKind =
  | 'omp-default'
  | 'pi-default'
  | 'env-agent-dir'
  | 'env-session-dir'
  | 'config-session-dir'
  | 'custom'

/** 一个会话根目录（sessions 目录本身）及其来源 */
export interface SessionRootInfo {
  /** 稳定标识（用于分组与关联 SessionMeta.rootId），取规范化后的绝对路径 */
  id: string
  /** 展示标签，如「OMP · 默认目录」「自定义 · PI_CODING_AGENT_DIR」 */
  label: string
  /** 会话根目录绝对路径 */
  path: string
  kind: SessionRootKind
  /** 目录是否存在 */
  exists: boolean
}

/** 单个会话的列表元信息（只读头尾 16KB 解析，不含正文） */
export interface SessionMeta {
  /** 所属会话根目录标识（= SessionRootInfo.id） */
  rootId: string
  /** session 记录里的 uuid，缺失时用文件名（不含扩展名） */
  id: string
  /** .jsonl 文件绝对路径 */
  filePath: string
  /** 标题：title 记录 → title_change → session_info.name → 首条 user 文本 → 文件名 */
  title: string
  /** 首条 user 消息文本（120 字内），列表行摘要 */
  summary: string
  /** 会话真实工作目录（type:session.cwd） */
  cwd: string
  /** 会话创建时间（type:session.timestamp 的 ISO 串，缺失为空串） */
  createdAt: string
  /** 文件最后修改时间（fs.stat mtime 的 ISO 串） */
  updatedAt: string
  /** 最后一条 model_change 归一化后的模型标识（provider/model，可空） */
  model?: string
  /** 归属 Agent（根目录来源推断 + 路径/记录方言兜底），决定恢复命令 */
  agent: AgentId | null
  /** 文件字节数 */
  size: number
}

/** 会话原始内容（供只读查看） */
export interface SessionRaw {
  filePath: string
  content: string
  /** 内容是否因过大被截断 */
  truncated: boolean
}

/** 一次工具调用；args 为紧凑 JSON 文本并做长度截断，避免庞大参数进入 IPC */
export interface SessionToolCall {
  id: string
  name: string
  args: string
}

export type SessionMessageRole = 'user' | 'assistant' | 'toolResult'

/**
 * 结构化阅读器用的单条消息。
 * 只保留展示所需字段：providerPayload、contextSnapshot、details、
 * thinkingSignature 等大字段一律不进入渲染层。
 */
export interface SessionMessage {
  role: SessionMessageRole
  /** 正文（所有 text 块拼接，单块最多 2KB） */
  text: string
  /** 思考内容（单块最多 2KB，默认折叠展示） */
  thinking?: string
  toolCalls?: SessionToolCall[]
  toolCallId?: string
  toolName?: string
  isError?: boolean
  /** 记录时间戳（ISO 串，缺失为空串） */
  ts: string
  /** assistant 本次回复的 totalTokens（缺失或为 0 时不展示） */
  tokens?: number
  /** assistant 实际使用的模型（provider/model） */
  model?: string
  /** stopReason=error/aborted 或 errorMessage 存在的错误说明 */
  errorMessage?: string
}

/** 会话全文汇总统计（只保留阅读器真正展示的计数） */
export interface SessionStats {
  messages: number
  questions: number
  toolCalls: number
  errors: number
  totalTokens: number
  /** 去重后出现过的模型（model_change 与 assistant 消息） */
  models: string[]
  /** 首条记录时间（ISO 串，缺失为空串） */
  startedAt: string
  /** 末条记录时间（ISO 串，缺失为空串） */
  endedAt: string
}

/** 按需加载的结构化会话全文 */
export interface SessionTranscript {
  /** 校验通过的会话文件绝对路径 */
  filePath: string
  messages: SessionMessage[]
  stats: SessionStats
  /** 文件超过 24MB，仅解析了前 24MB 的完整行 */
  truncated: boolean
}

/** pi 的思考等级（pi 文档：defaultThinkingLevel） */
export const EFFORT_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** 技能更新检查结果：失败仓库显式上报，不再静默吞掉导致「全部最新」的误导 */
export interface SkillUpdateCheckResult {
  /** 有更新的技能目录名 */
  updated: string[]
  /** 与安装时快照不一致（本地有过修改）的技能目录名 */
  modified: string[]
  /** 检查失败的仓库及原因 */
  failed: Array<{ repo: string; message: string }>
}

/**
 * omp 在 pi 7 档之外额外支持的思考等级（OMP 19.x 核对，见 thinking/levels 的 THINKING_EFFORTS）：
 * - persistent：长时运行模式，永不按深度推断，只能显式选择；
 * - auto：由模型能力自动裁定思考深度。
 * defaultThinkingLevel 的官方枚举只有 minimal..max + persistent + auto，不含 off
 * （off 仅在角色后缀 Provider/model:off 里被解析器接受），表单侧使用时需过滤 off。
 */
export const OMP_EFFORT_LEVELS = [...EFFORT_LEVELS, 'persistent', 'auto'] as const

/**
 * omp 内置模型角色（omp 18.x）。
 * 前 10 个是 chat 角色，后 5 个是按模型「种类」选型的角色（图片/搜索/语音/听写/评审）。
 * 自定义角色（modelTags / cycleOrder 引入）不在列表内，由用户手工输入。
 */
export const OMP_KNOWN_ROLES = [
  // chat 角色
  'default',
  'smol',
  'slow',
  'plan',
  'vision',
  'commit',
  'task',
  'advisor',
  'tiny',
  'memory',
  // 按模型种类选型的角色
  'image',
  'web',
  'speech',
  'dictation',
  'judge'
] as const

/** 内置角色的中文说明（模型切换页角色名下的小字、悬停提示），自定义角色不在表内 */
export const OMP_ROLE_DESCRIPTIONS: Record<(typeof OMP_KNOWN_ROLES)[number], string> = {
  default: '日常对话默认模型',
  smol: '简单任务快速模型',
  slow: '深度推理慢思考',
  plan: '制定任务执行计划',
  vision: '识别理解图片',
  commit: '生成 git 提交信息',
  task: '子代理执行子任务',
  advisor: '解答疑问给建议',
  tiny: '标题等极小任务',
  memory: '长期记忆管理',
  image: '图片生成',
  web: '联网搜索网页',
  speech: '语音识别转文字',
  dictation: '语音输入听写',
  judge: '评审结果打分'
}

/**
 * 应用自更新状态机（electron-updater 事件归一化）：
 * - dev：开发环境不检查更新
 * - checking：正在检查
 * - available：发现新版本（autoDownload=false，未自动下载）
 * - not-available：已是最新
 * - downloading：下载中（带进度）
 * - downloaded：下载完成，待重启安装
 * - error：检查/下载出错
 */
export type UpdaterStatus =
  | 'idle'
  | 'dev'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

/** 主进程推送给渲染层的更新状态事件 */
export interface UpdaterEvent {
  status: UpdaterStatus
  /** 新版本号（available / downloaded 时有） */
  version?: string
  /** 下载进度百分比 0-100（downloading 时有） */
  percent?: number
  /** 错误信息（error 时有） */
  message?: string
}
