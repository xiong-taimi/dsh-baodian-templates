#!/usr/bin/env node
/**
 * 爆点设计台 · 模板仓库发布脚本
 * 把 build.cjs 产出的 dist/ 打成两个 npm 包并发布：
 *   dsh-baodian-gallery        目录包（index.json + index.json.sig + thumbs/）
 *   dsh-baodian-gallery-packs  内容包（d/<id>/<rev>/）
 *
 * 用法：
 *   node publish.cjs pack     只打包，产出 dist/*.tgz
 *   node publish.cjs publish  打包并发布（需先登录 registry）
 *
 * 环境变量：
 *   DSH_GALLERY_REGISTRY   npm registry，默认 https://registry.npmjs.org
 *   GALLERY_SCOPE          作用域，如 @baodian；发布到 GitHub Packages 时必须设
 *   DSH_GALLERY_SIGN_KEY   私钥 PEM 路径（index.json 已由 build.cjs 签好）
 */
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const ROOT = __dirname
const DIST = path.join(ROOT, 'dist')
const REG = process.env.DSH_GALLERY_REGISTRY || 'https://registry.npmjs.org'
const SCOPE = process.env.GALLERY_SCOPE || ''
const CATALOG = 'dsh-baodian-gallery'
const PACKS = 'dsh-baodian-gallery-packs'
const nameOf = (n) => (SCOPE ? SCOPE + '/' + n : n)
const ver = process.env.PACK_VER || '2026.1206.1'

function need(p) {
  if (!fs.existsSync(p)) throw new Error('缺 ' + p + '，先跑 node build.cjs')
}

/** 把 files 从 DIST 复制进 dir，写 package.json，npm pack 到 DIST，改名 <name>.tgz */
function make(dirName, displayName, files, desc) {
  const dir = path.join(DIST, dirName)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  for (const f of files) {
    const dst = path.join(dir, f)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(path.join(DIST, f), dst)
  }
  const pkg = {
    name: displayName,
    version: ver,
    description: desc,
    private: false,
    files: files.concat('package.json'),
    license: 'CC0-1.0',
    publishConfig: { registry: REG, access: 'public' },
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  // npm pack 对 @scope/name 生成的是 scope-name-<ver>.tgz（去掉 @），名字要归一化后再匹配
  const unscoped = displayName.replace(/^@/, '').replace(/\//g, '-')
  const before = new Set(fs.readdirSync(DIST).filter((f) => f.endsWith('.tgz')))
  execSync('npm pack --pack-destination "' + DIST + '"', { cwd: dir, stdio: 'pipe' })
  const made = fs.readdirSync(DIST).find((f) => f.endsWith('.tgz') && !before.has(f) && f.startsWith(unscoped + '-'))
    || fs.readdirSync(DIST).find((f) => f.endsWith('.tgz') && f.startsWith(unscoped + '-'))
  if (!made) throw new Error('npm pack 没产出预期的 tgz（期望前缀 ' + unscoped + '-）')
  const out = path.join(DIST, dirName + '.tgz')
  if (fs.existsSync(out)) fs.rmSync(out)
  fs.renameSync(path.join(DIST, made), out)
  return { out, dir, files }
}

function main() {
  const mode = process.argv[2] || 'pack'
  need(path.join(DIST, 'index.json'))
  need(path.join(DIST, 'index.json.sig'))
  need(path.join(DIST, 'd'))

  // 目录包
  const catFiles = ['index.json', 'index.json.sig']
  if (fs.existsSync(path.join(DIST, 'thumbs')))
    for (const f of fs.readdirSync(path.join(DIST, 'thumbs'))) catFiles.push('thumbs/' + f)
  const cat = make(CATALOG, nameOf(CATALOG), catFiles, '爆点设计台 模板市场目录（签名）')
  console.log('目录包:', path.basename(cat.out), (fs.statSync(cat.out).size / 1024).toFixed(1) + 'KB')

  // 内容包
  const dFiles = []
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) walk(path.join(d, e.name), r)
      else dFiles.push(r)
    }
  }
  walk(path.join(DIST, 'd'), 'd')
  const packs = make(PACKS, nameOf(PACKS), dFiles, '爆点设计台 模板内容包')
  console.log('内容包:', path.basename(packs.out), (fs.statSync(packs.out).size / 1024).toFixed(1) + 'KB', '(' + dFiles.length + ' 文件)')

  if (mode === 'publish') {
    for (const x of [cat, packs]) {
      console.log('发布', x.dir, '→', REG)
      execSync('npm publish --registry "' + REG + '"' + (SCOPE ? ' --access public' : ''), { cwd: x.dir, stdio: 'inherit' })
    }
    console.log('\n完成。')
  } else {
    console.log('\n完成。发布：node publish.cjs publish')
  }
}
main()
