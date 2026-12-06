#!/usr/bin/env node
/**
 * 爆点设计台 · 模板仓库构建
 *
 * 源码仓库结构：templates/<id>/  （每套模板一个目录，一个目录就是一个独立单元）
 * 产物：dist/  目录包 dsh-baodian-gallery + 内容批次包 dsh-baodian-gallery-packs
 *
 * 用法：
 *   node build.cjs                 全量：校验 + 截图 + 生成索引 + 打包
 *   node build.cjs --no-shots      只校验和打索引（不截图，CI 里跑得快）
 *   node build.cjs --check-only    只校验，不产物
 *   node build.cjs <id> ...        只处理指定模板
 *
 * 环境变量：
 *   PLUGIN_DIR        插件目录（复用 lib/gallery/policy.js 校验器与 lib/browser.js）
 *   CHROME_BIN        Chrome 路径（截图用）
 *   DSH_GALLERY_SIGN_KEY  私钥 PEM 路径（签名 index.json；不设则不签名）
 *   SERIAL            目录序列号（单调递增；不设则按日期生成）
 */
const fsp = require('fs')
const path = require('path')
const crypto = require('crypto')
const { pathToFileURL } = require('url')

process.env.TEMP = process.env.TEMP || process.env.TMP || '/tmp'
process.env.TMP = process.env.TMP || process.env.TEMP

const ROOT = __dirname
const TPL = path.join(ROOT, 'templates')
const DIST = path.join(ROOT, 'dist')
const REV = '0000001'
const SIZE = { miniprogram: [375, 812], app: [390, 844], tablet: [820, 1180], desktop: [1280, 800], web: [1280, 800], poster: [1080, 1350], slides: [1280, 720] }

// 质量门槛（相对官方范本均值，可用环境变量覆盖）
const GATE = {
  svgPerScreen: Number(process.env.GATE_SVG || 12),
  minHTMLKB: Number(process.env.GATE_HTML_KB || 15),
  maxPlaceholders: Number(process.env.GATE_PLACEHOLDER || 0),
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const kb = (n) => +(n / 1024).toFixed(1)

/** 找到插件目录：环境变量优先，其次常见同仓布局 */
function pluginDir() {
  const cands = [
    process.env.PLUGIN_DIR,
    path.join(ROOT, '..', 'dsh-plugins', 'dsh-frontend-workbench'),
    path.join(ROOT, '..', 'dsh-frontend-workbench'),
    path.join(ROOT, 'plugin'),
  ].filter(Boolean)
  for (const c of cands) {
    if (fsp.existsSync(path.join(c, 'lib', 'gallery', 'policy.js'))) return c
  }
  return ''
}

/** 读一个模板目录 → { id, manifest, files[] } */
function readTemplate(id) {
  const dir = path.join(TPL, id)
  const files = []
  const walk = (d, rel) => {
    for (const e of fsp.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) walk(path.join(d, e.name), r)
      else files.push({ path: r, data: fsp.readFileSync(path.join(d, e.name)) })
    }
  }
  walk(dir, '')
  files.sort((a, b) => (a.path < b.path ? -1 : 1))
  return { id, dir, files }
}

/** 质量体检：不达标就记一条 */
function quality(files, manifest) {
  const htmls = files.filter((f) => f.path.endsWith('.html'))
  const css = files.filter((f) => f.path.endsWith('.css'))
  const htmlTxt = htmls.map((f) => f.data.toString('utf8')).join('\n')
  const cssTxt = css.map((f) => f.data.toString('utf8')).join('\n')
  const svg = (htmlTxt.match(/<svg/g) || []).length
  const per = htmls.length ? svg / htmls.length : 0
  const kbEach = htmls.map((f) => kb(f.data.length))
  const placeholders = (htmlTxt.match(/示例文字|标题一|Lorem ipsum|待填|TODO/gi) || []).length
  const problems = []
  if (per < GATE.svgPerScreen) problems.push('每屏 SVG ' + per.toFixed(1) + ' < ' + GATE.svgPerScreen)
  const thin = kbEach.filter((n) => n < GATE.minHTMLKB)
  if (thin.length) problems.push('有 ' + thin.length + ' 屏 < ' + GATE.minHTMLKB + 'KB（' + kbEach.join('/') + '）')
  if (placeholders > GATE.maxPlaceholders) problems.push('占位文案 ' + placeholders + ' 处')
  if (!/--(text|font)-/.test(cssTxt)) problems.push('tokens.css 缺字号/字体变量')
  if (!/serif/i.test(cssTxt)) problems.push('缺衬线字体栈')
  if (!/radial-gradient|repeating-linear-gradient|linear-gradient\(/.test(cssTxt)) problems.push('缺背景质感层')
  // 屏幕清单与文件要对得上
  for (const s of manifest.screens || []) {
    if (!files.some((f) => f.path === s.file)) problems.push('screens 里登记的 ' + s.file + ' 不存在')
  }
  return { svg, per, kbEach, placeholders, problems }
}

async function main() {
  const args = process.argv.slice(2)
  const noShots = args.includes('--no-shots')
  const checkOnly = args.includes('--check-only')
  const wanted = args.filter((a) => !a.startsWith('--'))

  const pd = pluginDir()
  if (!pd) throw new Error('找不到插件目录（设置 PLUGIN_DIR）')
  const { checkPack } = await import(pathToFileURL(path.join(pd, 'lib', 'gallery', 'policy.js')).href)

  const ids = (wanted.length ? wanted : fsp.readdirSync(TPL).filter((d) => fsp.existsSync(path.join(TPL, d, 'design.json'))))
  if (!ids.length) throw new Error('templates/ 下没有可构建的模板')

  let bad = 0
  const entries = []
  let browser = null
  if (!noShots && !checkOnly) {
    const { createBrowser } = await import(pathToFileURL(path.join(pd, 'lib', 'browser.js')).href)
    browser = createBrowser({ bin: process.env.CHROME_BIN || undefined, log: (e) => console.log('  browser:', String(e).slice(0, 120)) })
    if (!browser.available()) { console.log('⚠ 找不到 Chrome，跳过截图（用 --no-shots 可静默跳过）'); browser = null }
  }

  for (const id of ids) {
    const { dir, files } = readTemplate(id)
    const mf = files.find((f) => f.path === 'design.json')
    if (!mf) { console.log('✗', id, '缺 design.json'); bad++; continue }
    const manifest = JSON.parse(mf.data.toString('utf8'))

    // 1. 安全校验（与市场安装时完全同一套规则）
    const cp = checkPack(files, { mode: 'install' })
    // 2. 质量体检
    const q = quality(files, manifest)

    const ok = cp.ok && !q.problems.length
    if (!ok) bad++
    console.log((ok ? '✓' : '✗'), id.padEnd(24), String(manifest.kind || '?').padEnd(12),
      'HTML ' + q.kbEach.join('/') + 'KB', '| SVG/屏 ' + q.per.toFixed(1), '| flags ' + (cp.flags || []).length)
    if (!cp.ok) console.log('   安全:', JSON.stringify(cp.errors).slice(0, 300))
    for (const p of q.problems) console.log('   质量:', p)
    if (checkOnly) continue

    // 3. 截图 + 封面
    const [w, h] = SIZE[manifest.kind] || SIZE.web
    const shots = []
    let thumb = null
    if (browser) {
      fsp.mkdirSync(path.join(dir, '_shots'), { recursive: true })
      for (const sc of manifest.screens) {
        const url = 'file:///' + path.join(dir, sc.file).replace(/\\/g, '/')
        const buf = await browser.withPage({ url, w, h, scale: 1 }, (p) => p.shot({ quality: 80 }))
        const name = '_shots/' + sc.file.replace(/\.html$/i, '') + '.jpg'
        fsp.writeFileSync(path.join(dir, name), buf)
        shots.push({ p: name, sha256: sha(buf), size: buf.length })
      }
      const turl = 'file:///' + path.join(dir, manifest.screens[0].file).replace(/\\/g, '/')
      thumb = await browser.withPage({ url: turl, w, h, scale: 0.5 }, (p) => p.shot({ format: 'webp' }))
      fsp.mkdirSync(path.join(ROOT, '.build', 'thumbs'), { recursive: true })
      fsp.writeFileSync(path.join(ROOT, '.build', 'thumbs', id + '.webp'), thumb)
    }

    // 4. 索引条目（含 _shots 的文件清单）
    const all = []
    const walk = (d, rel) => {
      for (const e of fsp.readdirSync(d, { withFileTypes: true })) {
        if (e.name === '_shots') continue   // 截图单独登记在 shots，不进 files
        const r = rel ? rel + '/' + e.name : e.name
        if (e.isDirectory()) walk(path.join(d, e.name), r)
        else { const b = fsp.readFileSync(path.join(d, e.name)); all.push({ p: r, sha256: sha(b), size: b.length }) }
      }
    }
    walk(dir, '')
    all.sort((a, b) => (a.p < b.p ? -1 : 1))

    entries.push({
      id, type: 'template', rev: REV,
      title: manifest.title, description: manifest.description, kind: manifest.kind,
      style: manifest.style || 'custom',
      categories: manifest.categories || [], tags: manifest.tags || [], lang: manifest.lang || 'zh',
      license: manifest.license || 'CC0-1.0', author: { login: 'baodian', id: 0 }, ai: manifest.ai || null,
      screens: manifest.screens, files: all, shots,
      thumb: thumb ? { p: 'thumbs/' + id + '.webp', sha256: sha(thumb), size: thumb.length } : null,
      pack: { v: process.env.PACK_VER || '2026.1206.1', path: 'd/' + id + '/' + REV + '/' },
      digest: sha(all.map((x) => x.p + x.sha256).join('')),
      dark: false, featured: true,
      added: process.env.TPL_ADDED || '2026-12-06T00:00:00Z',
      updated: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
      bytes: all.reduce((a, b) => a + b.size, 0),
    })
  }
  if (browser) browser.destroy()

  if (checkOnly) { console.log(bad ? '\n有 ' + bad + ' 套不达标' : '\n全部达标'); process.exitCode = bad ? 1 : 0; return }

  // 5. 写产物
  fsp.rmSync(DIST, { recursive: true, force: true })
  fsp.mkdirSync(DIST, { recursive: true })
  const serial = Number(process.env.SERIAL || new Date().toISOString().slice(0, 10).replace(/-/g, '') * 100 + 1)
  const index = { format: 1, serial, generated: new Date().toISOString().slice(0, 10), designs: entries, systems: [], styles: [] }
  const idxBuf = Buffer.from(JSON.stringify(index, null, 2))
  fsp.writeFileSync(path.join(DIST, 'index.json'), idxBuf)

  // 签名
  const keyPath = process.env.DSH_GALLERY_SIGN_KEY
  if (keyPath && fsp.existsSync(keyPath)) {
    const key = crypto.createPrivateKey(fsp.readFileSync(keyPath, 'utf8'))
    const sig = crypto.sign(null, idxBuf, key)
    fsp.writeFileSync(path.join(DIST, 'index.json.sig'), sig.toString('base64'))
    console.log('已签名 index.json')
  } else {
    console.log('⚠ 未设 DSH_GALLERY_SIGN_KEY，未签名（不能发布）')
  }

  // 内容目录 d/<id>/<rev>/
  const payload = DIST
  for (const id of ids) {
    const src = path.join(TPL, id)
    const dst = path.join(payload, 'd', id, REV)
    fsp.mkdirSync(dst, { recursive: true })
    const cpDir = (d, rel) => {
      for (const e of fsp.readdirSync(d, { withFileTypes: true })) {
        if (e.name === '_shots') continue
        const r = rel ? rel + '/' + e.name : e.name
        if (e.isDirectory()) { fsp.mkdirSync(path.join(dst, r), { recursive: true }); cpDir(path.join(d, e.name), r) }
        else fsp.copyFileSync(path.join(d, e.name), path.join(dst, r))
      }
    }
    cpDir(src, '')
    // 截图跟着内容包走
    const sh = path.join(src, '_shots')
    if (fsp.existsSync(sh)) {
      fsp.mkdirSync(path.join(dst, '_shots'), { recursive: true })
      for (const f of fsp.readdirSync(sh)) fsp.copyFileSync(path.join(sh, f), path.join(dst, '_shots', f))
    }
  }
  // 封面：把 .build/thumbs 搬进 dist/thumbs
  fsp.mkdirSync(path.join(DIST, 'thumbs'), { recursive: true })
  const thDir = path.join(ROOT, '.build', 'thumbs')
  if (fsp.existsSync(thDir)) {
    for (const f2 of fsp.readdirSync(thDir)) {
      if (ids.some((i) => i + '.webp' === f2)) fsp.copyFileSync(path.join(thDir, f2), path.join(DIST, 'thumbs', f2))
    }
    fsp.rmSync(path.join(ROOT, '.build'), { recursive: true, force: true })
  }
  console.log(bad ? '\n⚠ ' + bad + ' 套有警告，产物已生成但建议先修' : '\n全部达标，产物已生成到 dist/')
  console.log('下一步：node publish.cjs')
  process.exitCode = bad ? 1 : 0
}
main().catch((e) => { console.error('失败:', e.message); process.exitCode = 1 })
