# 上架清单（AXHYHXA/dsh-peak-guard）

插件市场（设置 → 插件 → 发现）的列表来自精选仓库 `awesome-dsh-plugin/awesome-dsh-plugin`：
去那里提一个 PR，加一个 YAML 文件就算收录，站点与 dsh-market 会自动读取（通常一天内生效）。

包名已改成 **`dsh-token-peak-guard`**（`dsh-peak-guard` 与 `dsh-peak-scheduler` 在 npm 上都已被占用）。

## 第一步：建仓库并推送

`E:\dsh\dsh-peak-guard` 目前还不是 git 仓库。git 已装（2.56），没有 `gh` CLI，所以用网页建仓库再推：

```bash
cd E:\dsh\dsh-peak-guard
git init -b main
git add -A
git commit -m "feat: peak-hour scheduling guard for DSH"
git remote add origin https://github.com/AXHYHXA/dsh-peak-guard.git
git push -u origin main
```

仓库建好后：

- 给仓库加 topic `dsh-plugin`（About 齿轮 → Topics）；
- **仓库创建满 1 天**，awesome 仓库的 CI 才会接受这条 PR（会自动查仓库年龄）。

## 第二步：发 npm

`package.json` 已备好：`name` = `dsh-token-peak-guard`、`private` 已去掉、`repository`/`homepage`/`bugs` 指回 GitHub、`license` MIT、`engines.dsh` = `>=0.2.0-rc.1 <0.3.0`。

```bash
cd E:\dsh\dsh-peak-guard
npm login
npm publish --access public
```

发布后建议在 GitHub 建一个 `v1.0.0` release，并附上看下 `npm pack` 生成的 `dsh-token-peak-guard-1.0.0.tgz`。

（可选）要去掉本地那份 `link:` 安装、改成正式装 npm 包：先 `plugin_manager remove_bundle` 移除 `@local/dsh-peak-guard`，再 `dsh plugin --profile desktop add dsh-token-peak-guard`。

## 第三步：提 PR 加条目

- fork `awesome-dsh-plugin/awesome-dsh-plugin`；
- 新建 `data/plugins/AXHYHXA__dsh-peak-guard.yml`，内容用本目录 `entry.yml`；
- 一个 PR 最多 3 条条目；文件里不要写注释；描述含 `": "` 要加引号；
- 规则细节见该仓库 `contributing.md`。

条目里暂时没写 `tarball`，走 GitHub 仓库安装即可。若想改成 Release 直装，建好 release 后加一行：

```yaml
tarball: https://github.com/AXHYHXA/dsh-peak-guard/releases/download/v1.0.0/dsh-token-peak-guard-1.0.0.tgz
```

## 已经准备好的东西

| 项 | 状态 |
| --- | --- |
| `package.json` 的 `dsh.bundle.patch` + 根目录 `cordis.patch.yml` | 已有，市场的硬性要求 |
| 位图图标 `assets/icon.png` 96×96 | 已生成（市场不收 SVG） |
| `README.md` / `LICENSE` / `docs/DETAIL.md` | 已写 |
| `marketplace/entry.yml` | 已按格式写好，owner 已填 |
| 两个测试脚本 | `node test/window.test.mjs`、`node test/plugin.test.mjs` 均通过 |
