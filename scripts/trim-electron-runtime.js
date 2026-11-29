// electron-builder afterPack：裁剪 Windows 产物里用不到的运行时组件
// dxcompiler.dll / dxil.dll 只为 WebGPU(Dawn) 服务，本应用不使用 WebGPU，
// Chromium 页面渲染走 ANGLE(D3D) 路径，删除不影响显示（合计约 26MB）。
// 默认保留（如需进一步瘦身可加入 TRIM_FILES，权衡见注释）：
//  - LICENSES.chromium.html（约 15MB）：Chromium 开源许可证全文，删除有合规风险
//  - vk_swiftshader.dll（约 5MB）：无 GPU 驱动环境的软件渲染兜底
// Electron 44+ 已静态链接 ANGLE，libEGL/libGLESv2 不再随包分发；文件缺失时静默跳过。
const { join } = require('path')
const { unlink } = require('fs/promises')

const TRIM_FILES = ['dxcompiler.dll', 'dxil.dll']

/** @param {{electronPlatformName: string, appOutDir: string}} context */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  await Promise.all(
    TRIM_FILES.map(async (name) => {
      await unlink(join(context.appOutDir, name)).catch(() => {})
    })
  )
}
