#!/usr/bin/env node
/**
 * 爆点设计台 · 模板仓库发布
 * 把 build.cjs 产出的 dist/ 打成两个 npm 包：
 *   dsh-baodian-gallery        目录包（index.json + index.json.sig + thumbs/）
 *   dsh-baodian-gallery-packs  内容批次包（d/<id>/<rev>/）
 *
 * 用法：
 *   node publish.cjs pack       只打包，产出 dist/*.tgz
 *   node publish.cjs publish    打包并 npm publish（需 registry 已登录）
 *
 * 环境变量：
 *   DSH_GALLERY_REGISTRY  npm registry 地址，默认 https://npm.pkg.github.com
 *   NPM_TOKEN             GitHub Packages 的 token（CI 用）
 */
const fsp = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const ROOT = __dirname
const DIST = path.join(ROOT, 'dist')
const REG = process.env.DSH_GALLERY_REGISTRY || 'https://npm.pkg.github.com'
const CATALOG = 'dsh-baodian-gallery'
const PACKS = 'dsh-baodian-gallery-packs'

function need(p) { if (!fsp.existsSync(p)) throw new Error('缺 ' + p + '，先跑 node build.cjs') }

function makePkg(name, files, extra) {
  const dir = path.join(DIST, name)
  fsp.rmSync(dir, { recursive: true, force: true })
  fsp.mkdirSync(dir, { recursive: true })
  for (const f of files) {
    const dst = path.join(dir, f)
    fsp.mkdirSync(path.dirname(dst), { recursive: true })
    fsp.copyFileSync(path.join(DIST, f), dst)
  }
  const pkg = {
    name, version: process.env.PKG_VER || '2026.1206.1',
    description: extra, private: false,
    files: files.concat('package.json'),
    repository: { type: 'git', url: 'https://github.com/baodian/dsh-baodian-templates' },
    publishConfig: { registry: REG },
  }
  fsp.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  const tgz = path.join(DIST, name + '.tgz')
  execSync('npm pack --pack-destination "' + DIST + '"', { cwd: dir, stdio: 'pipe' })
  // npm pack 产出 <name>-<version>.tgz，改名成 <name>.tgz
  const made = fsp.readdirSync(DIST).find((f) => f.startsWith(name + '-') && f.endsWith('.tgz'))
  if (made) fsp.renameSync(path.join(DIST, made), tgz)
  return tgz
}

function main() {
  const mode = process.argv[2] || 'pack'
  need(path.join(DIST, 'index.json'))
  need(path.join(DIST, 'index.json.sig'))

  // 目录包：index.json + sig + thumbs/
  const catFiles = ['index.json', 'index.json.sig']
  const thDir = path.join(DIST, 'thumbs')
  if (fsp.existsSync(thDir)) for (const f of fsp.readdirSync(thDir)) catFiles.push('thumbs/' + f)
  const cat = makePkg(CATALOG, catFiles, '爆点设计台 模板市场目录（签名）')
  console.log('目录包:', path.basename(cat), (fsp.statSync(cat).size / 1024).toFixed(1) + 'KB')

  // 内容包：payload/d/**
  const dDir = path.join(DIST, 'd')
  need(dDir)
  const dFiles = []
  const walk = (d, rel) => {
    for (const e of fsp.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) walk(path.join(d, e.name), r)
      else dFiles.push({ abs: path.join(d, e.name), rel: r })
    }
  }
  walk(dDir, 'd')
  // 内容包直接把 d/ 复制到包根
  const packsDir = path.join(DIST, PACKS)
  fsp.rmSync(packsDir, { recursive: true, force: true })
  fsp.mkdirSync(packsDir, { recursive: true })
  for (const f of dFiles) {
    const dst = path.join(packsDir, f.rel)
    fsp.mkdirSync(path.dirname(dst), { recursive: true })
    fsp.copyFileSync(f.abs, dst)
  }
  const pkg = {
    name: PACKS, version: process.env.PKG_VER || '2026.1206.1',
    description: '爆点设计台 模板内容批次包', private: false,
    files: dFiles.map((f) => f.rel).concat('package.json'),
    repository: { type: 'git', url: 'https://github.com/baodian/dsh-baodian-templates' },
    publishConfig: { registry: REG },
  }
  fsp.writeFileSync(path.join(packsDir, 'package.json'), JSON.stringify(pkg, null, 2))
  execSync('npm pack --pack-destination "' + DIST + '"', { cwd: packsDir, stdio: 'pipe' })
  const made = fsp.readdirSync(DIST).find((f) => f.startsWith(PACKS + '-') && f.endsWith('.tgz'))
  const packs = path.join(DIST, PACKS + '.tgz')
  if (made) fsp.renameSync(path.join(DIST, made), packs)
  console.log('内容包:', path.basename(packs), (fsp.statSync(packs).size / 1024).toFixed(1) + 'KB', '(' + dFiles.length + ' 个文件)')

  if (mode === 'publish') {
    for (const dir of [path.join(DIST, CATALOG), packsDir]) {
      console.log('发布', path.basename(dir), '→', REG)
      execSync('npm publish --registry "' + REG + '"', { cwd: dir, stdio: 'inherit' })
    }
    console.log('\n完成。插件端设置 DSH_DESIGN_GALLERY_REGISTRY=' + REG)
  } else {
    console.log('\n完成。发布：node publish.cjs publish')
  }
}
main()
