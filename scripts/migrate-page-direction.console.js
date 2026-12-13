/*
 * 将旧 book_texture.direction 迁移到 attributes.page_direction。
 *
 * 用法：
 * 1. 打开应用页面。
 * 2. 打开浏览器 DevTools Console。
 * 3. 粘贴本文件全部内容并回车。
 *
 * 注意：
 * - 使用现有 updateItem API，因此被修改 item 的 update_date 会刷新。
 * - 建议先备份存储库，并暂时停止其它写入操作。
 * - 脚本只处理带 book_texture 的 item，可重复执行。
 */
(() => {
  const CONFIG = {
    dry_run: false,
    page_size: 200,
    concurrency: 4,
    log_every: 100,
  }

  const ACTION_URL = new URL('/action', window.location.origin).toString()
  let stopped = false
  window.stopPageDirectionMigration = () => {
    stopped = true
    console.log('[page-direction] 已请求停止；当前批次完成后退出')
  }

  function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  function parseDirection(value) {
    return value === 'rtl' || value === 'ltr' ? value : null
  }

  function parseBookTexture(raw) {
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw)
      } catch {
        return null
      }
    }
    return isRecord(raw) ? raw : null
  }

  function migrateAttributes(attributes) {
    if (!isRecord(attributes)) {
      return { changed: false, reason: 'invalid-attributes' }
    }

    const raw = attributes.book_texture
    if (raw === undefined) {
      return { changed: false, reason: 'no-book-texture' }
    }

    const config = parseBookTexture(raw)
    if (!isRecord(config)) {
      return { changed: false, reason: 'invalid-book-texture' }
    }

    const existing = parseDirection(attributes.page_direction)
    const legacy = parseDirection(config.direction)
    const next = existing ?? legacy
    if (next === null) {
      return { changed: false, reason: 'no-direction' }
    }

    const hasLegacyDirection = Reflect.has(config, 'direction')
    if (existing === next && !hasLegacyDirection) {
      return { changed: false, reason: 'already-migrated' }
    }

    const nextConfig = { ...config }
    delete nextConfig.direction

    return {
      changed: true,
      direction: next,
      conflict: existing !== null && legacy !== null && existing !== legacy,
      attributes: {
        ...attributes,
        page_direction: next,
        book_texture: JSON.stringify(nextConfig),
      },
    }
  }

  // 暴露给自动化测试使用；不影响控制台迁移流程
  window.__pageDirectionMigrationMigrateAttributes = migrateAttributes

  async function action(name, payload) {
    const response = await fetch(ACTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: name, payload }),
    })
    if (!response.ok) {
      throw new Error(`${name} ${response.status}: ${await response.text()}`)
    }
    return response.json()
  }

  async function runPool(items, worker, concurrency) {
    let index = 0
    async function workerLoop() {
      while (!stopped) {
        const current = index
        index += 1
        if (current >= items.length) {
          return
        }
        await worker(items[current])
      }
    }
    await Promise.all(
      Array.from(
        { length: Math.min(concurrency, items.length) },
        () => workerLoop(),
      ),
    )
  }

  async function main() {
    if (!CONFIG.dry_run) {
      const confirmed = window.confirm(
        '开始迁移 page_direction？\n\n' +
        '这会修改带 book_texture 的 item，并刷新它们的 update_date。\n' +
        '建议先备份存储库并停止其它写入操作。',
      )
      if (!confirmed) {
        console.log('[page-direction] 已取消')
        return
      }
    }

    let after_id
    let scanned = 0
    let changed = 0
    let updated = 0
    let failed = 0
    const skipped = new Map()
    const conflicts = []
    let page_count = 0

    while (!stopped) {
      const filters = [{
        invert: false,
        logic: 'and',
        rules: [{
          name: 'attribute_exists',
          input: 'book_texture',
          logic: 'and',
          invert: false,
        }],
      }]

      const items = await action('listingItemAdvanced', {
        sort_by: 'id',
        desc: false,
        limit: CONFIG.page_size,
        filter_groups: filters,
        ...(after_id === undefined ? {} : { after_id }),
      })

      if (!Array.isArray(items) || items.length === 0) {
        break
      }

      page_count += 1
      scanned += items.length

      const tasks = []
      for (const item of items) {
        const result = migrateAttributes(item.attributes)
        if (!result.changed) {
          skipped.set(result.reason, (skipped.get(result.reason) ?? 0) + 1)
          continue
        }
        if (result.conflict) {
          conflicts.push(item.id)
        }
        tasks.push({ item, result })
      }

      changed += tasks.length

      if (!CONFIG.dry_run && tasks.length > 0) {
        await runPool(tasks, async ({ item, result }) => {
          try {
            await action('updateItem', {
              id: item.id,
              data: { attributes: result.attributes },
            })
            updated += 1
            if (updated % CONFIG.log_every === 0) {
              console.log(
                `[page-direction] 进度：扫描 ${scanned}，更新 ${updated}，` +
                `待修改 ${changed}，失败 ${failed}`,
              )
            }
          } catch (error) {
            failed += 1
            console.error(`[page-direction] item ${item.id} 更新失败`, error)
          }
        }, CONFIG.concurrency)
      }

      const next_after_id = items[items.length - 1].id
      if (next_after_id === after_id) {
        console.warn('[page-direction] after_id 没有前进，停止以避免死循环')
        break
      }
      after_id = next_after_id

      console.log(
        `[page-direction] 第 ${page_count} 页：扫描 ${scanned}，` +
        `待修改 ${changed}，已更新 ${updated}，失败 ${failed}`,
      )
    }

    console.log('[page-direction] 完成')
    console.log({
      dry_run: CONFIG.dry_run,
      scanned,
      changed,
      updated,
      failed,
      skipped: Object.fromEntries(skipped),
      conflict_item_ids: conflicts.slice(0, 20),
      stopped,
    })
    if (conflicts.length > 0) {
      console.warn(
        `[page-direction] ${conflicts.length} 个 item 同时存在不同的 ` +
        'page_direction 和 book_texture.direction；已保留 page_direction 并删除旧字段',
      )
    }
  }

  main().catch(error => {
    console.error('[page-direction] 迁移失败', error)
  })
})()
