import type { AgentId } from '@shared/types'
import { cn } from '../lib/utils'

/**
 * Agent 品牌图标（内置 SVG，不依赖外部图片，明暗主题都清晰）：
 * - pi:  π 符号（pi.dev / badlogic/pi-mono 的品牌标识），蓝色圆角方块
 * - omp: ⌥ 符号（can1357/oh-my-pi 仓库的品牌标识），深灰圆角方块
 * - opencode: 官方标志的窗口框 + 内嵌方块光标（与 opencode.ai favicon 同形状），黑色圆角方块
 */
/** fill 存在时按填充渲染（evenOdd 还原官方标志的镂空窗框），否则按白描边渲染 */
interface GlyphPath {
  d: string
  fill?: string
  evenOdd?: boolean
}

const GLYPHS: Record<AgentId, { tile: string; paths: GlyphPath[] }> = {
  pi: {
    tile: '#2563eb',
    paths: [
      { d: 'M5.5 8.2 C6.5 7 7.5 7 9 7.2 L18.5 7.2' },
      { d: 'M9.4 7.4 C9.4 11 8.9 14.4 7.8 17' },
      { d: 'M14.8 7.4 L14.8 15 C14.8 16.4 15.6 17.2 17 16.8' }
    ]
  },
  omp: {
    tile: '#27272a',
    paths: [{ d: 'M5 7.5 L9.5 7.5 L14.5 16.5 L19 16.5' }, { d: 'M14 7.5 L19 7.5' }]
  },
  opencode: {
    tile: '#131010',
    paths: [
      { d: 'M18 4.5 H6 V19.5 H18 Z M15 7.5 H9 V16.5 H15 Z', fill: '#ffffff', evenOdd: true },
      { d: 'M15 10.5 V16.5 H9 V10.5 Z', fill: '#5a5858' }
    ]
  }
}

export function AgentIcon({
  agent,
  className
}: {
  agent: AgentId
  className?: string
}): React.JSX.Element {
  const glyph = GLYPHS[agent]
  return (
    <svg viewBox="0 0 24 24" className={cn('size-4 shrink-0', className)} aria-hidden="true">
      <rect x="0.5" y="0.5" width="23" height="23" rx="5.5" fill={glyph.tile} />
      {/* 内描边：深色主题下深色方块不至于沉底 */}
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="23"
        rx="5.5"
        fill="none"
        stroke="rgba(255,255,255,0.18)"
      />
      {glyph.paths.map((p) =>
        p.fill ? (
          <path key={p.d} d={p.d} fill={p.fill} fillRule={p.evenOdd ? 'evenodd' : undefined} />
        ) : (
          <path
            key={p.d}
            d={p.d}
            fill="none"
            stroke="#fff"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )
      )}
    </svg>
  )
}
