const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const projectRoot = __dirname
const workspaceRoot = path.resolve(projectRoot, '../..')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(projectRoot)

// The shared package ships TypeScript sources, so Metro must watch and resolve
// the whole pnpm workspace rather than only apps/mobile.
config.watchFolders = [workspaceRoot]
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
]
// pnpm keeps transitive dependencies inside .pnpm/<pkg>/node_modules; leave
// hierarchical lookup enabled so Metro can find them from the requiring package.

// Dev-only screens live behind a single alias. Production exports (and any dev
// bundle started without EXPO_PUBLIC_DEN_DEV_TOOLS=1) resolve an empty module,
// so the GPS override and its strings never enter the bundle.
const devToolsEnabled =
  process.env.EXPO_PUBLIC_DEN_DEV_TOOLS === '1' && process.env.NODE_ENV !== 'production'

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@dev-tools') {
    return {
      type: 'sourceFile',
      filePath: path.resolve(
        projectRoot,
        devToolsEnabled ? 'src/dev/index.ts' : 'src/dev-stub/index.ts',
      ),
    }
  }
  return context.resolveRequest(context, moduleName, platform)
}

module.exports = config
