import type { ConfigFieldDef } from '../../shared/types'

/**
 * pi 与 omp 共用的配置字段（键名一致、语义一致）。
 * 两个 CLI 同源（都基于 pi-coding-agent），抽出来避免两张表各自维护一份。
 * 例外：会话树筛选（treeFilterMode）两边可选值已分叉，
 * omp 用 OMP_TREE_FILTER_MODE_FIELD 单独定义，不在此共用。
 */

/** 队列消息投递方式 */
export const STEERING_MODE_FIELD: ConfigFieldDef = {
  key: 'steeringMode',
  type: 'select',
  label: '队列消息投递',
  desc: '运行中排队消息的投递方式',
  options: ['all', 'one-at-a-time'],
  allowCustom: true
}

/** 一轮结束后追加消息的投递方式 */
export const FOLLOW_UP_MODE_FIELD: ConfigFieldDef = {
  key: 'followUpMode',
  type: 'select',
  label: '追加消息投递',
  options: ['all', 'one-at-a-time'],
  allowCustom: true
}

/**
 * omp 的会话树默认筛选。取值/默认值已与 pi 分叉（OMP 19.x）：
 * omp 多一个 branches 且默认就是 branches；pi 没有 branches、默认 default。
 * 两边不可共用同一份选项，故单独定义。
 */
export const OMP_TREE_FILTER_MODE_FIELD: ConfigFieldDef = {
  key: 'treeFilterMode',
  type: 'select',
  label: '会话树默认筛选',
  options: ['branches', 'default', 'no-tools', 'user-only', 'labeled-only', 'all'],
  allowCustom: true
}

/** 双击 Escape（输入框为空时）的行为 */
/** /tree 打开时的默认筛选 */
export const TREE_FILTER_MODE_FIELD: ConfigFieldDef = {
  key: 'treeFilterMode',
  type: 'select',
  label: '会话树默认筛选',
  options: ['default', 'no-tools', 'user-only', 'labeled-only', 'all'],
  allowCustom: true
}

/** 自动补全下拉可见条数 */
export const AUTOCOMPLETE_MAX_VISIBLE_FIELD: ConfigFieldDef = {
  key: 'autocompleteMaxVisible',
  type: 'number',
  label: '补全可见条数',
  desc: '3 - 20'
}

/** 隐藏思考块 */
export const HIDE_THINKING_BLOCK_FIELD: ConfigFieldDef = {
  key: 'hideThinkingBlock',
  type: 'boolean',
  label: '隐藏思考块',
  desc: '在对话记录里隐藏思考内容'
}

/** 用终端原生光标替代自绘光标（输入法场景更稳）；pi 与 omp 同名同义 */
export const SHOW_HARDWARE_CURSOR_FIELD: ConfigFieldDef = {
  key: 'showHardwareCursor',
  type: 'boolean',
  label: '使用终端光标',
  desc: '用终端原生光标替代自绘光标（输入法场景更稳）'
}
