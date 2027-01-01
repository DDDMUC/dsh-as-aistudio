// dsh-as-aistudio - the component-row shell.
//
// One file, mounted once per component row in cordis.patch.yml. A Loader row
// mounts whatever its `name` resolves to, so every component row is named
// `dsh-as-aistudio/<suffix>` - package.json maps all five suffixes to THIS
// file - and carries the real component package in `config.plugin`. The shell
// is what turns that name into a mount:
//
//     const namespace = await import('./vendor/host/' + id + '.js')
//     await (ctx.use ?? ctx.plugin)(namespace.default ?? namespace.plugin ?? namespace)
//
// Why the row is a subpath of this package and not the component's own name:
//
//   * the plugin list is the deduplicated package identity set
//     (name + version), and a subpath of this package resolves to this one
//     identity - so five extra rows still cost exactly ZERO extra list rows;
//   * the client-module scanner only accepts an exact package specifier, so a
//     subpath row is never mistaken for a second browser source. The browser
//     halves keep travelling inside this package's single bundle (src/client.js),
//     served for this package's own row.
//
// The mount itself is the same one src/index.js used to do at runtime, with the
// same shape judgement (pluginOf) and the same "one entry reports its failure,
// every other entry still starts" contract - only now the Loader owns the row,
// so the failure is recorded on the row's fiber and /status can read it instead
// of trusting a private table. That is why apply AWAITS the child: a component
// whose start rejects leaves this row's fiber failed.
//
// The row config is read once per activation. Editing it in the plugin manager
// restarts the entry, which runs this apply again with the new value.
//
// The component's HOST half is vendored into this package (tools/vendor.mjs),
// exactly like its browser half: `config.plugin` names which component the row
// is, and the vendored file beside this one is what gets mounted. That is why
// installing the studio installs nothing else - and why a component's fix
// reaches the studio only through a re-vendor and a studio release.
import { COMPONENTS, STUDIO_ID } from './components.js'
import { pluginOf } from './index.js'

/** Loader display name of this shell (all five rows share it). */
export const name = STUDIO_ID + '/component'

/** Required services: none. The shell must be able to activate on its own. */
export const inject = []

/**
 * Row config schema, deliberately shapeless: the ONLY key this file reads is
 * `plugin`, and everything else belongs to the component package. Written as a
 * Standard Schema so it needs no dependency - the platform validates a row
 * against this before apply runs.
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: STUDIO_ID,
    validate(value) {
      if (value === undefined || value === null) return { value: undefined }
      if (typeof value !== 'object' || Array.isArray(value)) {
        return {
          issues: [
            {
              message: STUDIO_ID + ': a component row config must be a mapping with a "plugin" package name',
              path: [],
            },
          ],
        }
      }
      return { value }
    },
  },
}

/** The component id a row's `plugin` names, or null when it names none of ours. */
function componentIdOf(spec) {
  for (const component of COMPONENTS) {
    if (component.package === spec) return component.id
  }
  return null
}

/** The package name a row config names, or null when it names none. */
function pluginSpecOf(config) {
  if (config === null || config === undefined || typeof config !== 'object') return null
  const spec = config.plugin
  return typeof spec === 'string' && spec !== '' ? spec : null
}

/** A config value rendered for a diagnostic, never throwing. */
function describeConfig(config) {
  try {
    return JSON.stringify(config ?? null)
  } catch {
    return '[unrepresentable]'
  }
}

/** A failure rendered as one line. */
function messageOf(error) {
  return String((error && error.message) || error)
}

/**
 * Mount the component package the row's config names.
 *
 * Every failure path throws with a message that names this studio and the
 * offending specifier, so the Loader's own entry log is the whole diagnostic -
 * there is no second reporting channel to keep in sync.
 *
 * @param ctx - the row entry's context.
 * @param config - the row config: { plugin: "<package>" }.
 * @returns nothing, once the component's own fiber has settled.
 */
export async function apply(ctx, config) {
  const spec = pluginSpecOf(config)
  if (spec === null) {
    throw new Error(
      STUDIO_ID + ': this component row names no plugin; set config.plugin to the component package (row config: ' + describeConfig(config) + ')',
    )
  }
  const id = componentIdOf(spec)
  if (id === null) {
    throw new Error(
      STUDIO_ID +
        ': component ' +
        JSON.stringify(spec) +
        ' is not one of this studio\'s components (' +
        COMPONENTS.map((component) => component.package).join(', ') +
        ')',
    )
  }
  let namespace
  try {
    // The host half is vendored beside this file (tools/vendor.mjs), so the
    // component package does not have to be installed at all.
    namespace = await import('./vendor/host/' + id + '.js')
  } catch (error) {
    throw new Error(
      STUDIO_ID + ': component ' + JSON.stringify(spec) + ' could not be imported: ' + messageOf(error),
      { cause: error },
    )
  }
  const plugin = pluginOf(namespace)
  if (plugin === null) {
    throw new Error(
      STUDIO_ID + ': component ' + JSON.stringify(spec) + ' has no usable plugin shape (expected a function or an object with apply)',
    )
  }
  // No config: a component's own settings belong to its own row when it is
  // installed standalone, and the studio has always mounted it with defaults.
  // Cordis 4.3（DSH 0.4.1）起挂载子插件的正名是 `ctx.use`，`ctx.plugin` 只是
  // 保留的 @deprecated 别名（内部同样转调 `this.use(plugin, config)`）；0.4.0
  // 及更早的宿主只有 `ctx.plugin`。优先用 `ctx.use`，没有时回落 `ctx.plugin`，
  // 两个版本的 Cordis 都成立。
  //
  // 4.3.1-alpha.3（DSH 0.4.1-alpha.2）起 Fiber 是 thenable：`await fiber` 在
  // PENDING（声明的依赖服务还没就绪）时会抛 `FiberError('PENDING')`。而 shell
  // 的 await 只是为了把「组件启动失败」记到行上——**缺服务不算失败**：那个
  // fiber 会保留在等待态，服务一出现就自己起来（例如 webServer / agentPresets
  // 比 aistudio 的行就绪得晚）。所以改成读 `settle()` 的终态：只有 FAILED(3)
  // 才 rethrow；PENDING(0) / ACTIVE(2) / DISPOSED(4) 都不算行失败。
  const fiber = typeof ctx.use === 'function' ? ctx.use(plugin) : ctx.plugin(plugin)
  if (fiber !== null && fiber !== undefined && typeof fiber.settle === 'function') {
    const settled = await fiber.settle()
    if (settled.state === 3) throw settled.reason
  } else {
    // 老 Cordis 的 fiber（或测试桩的 Promise）：等 loading 完成，失败时照常抛。
    await fiber
  }
}
