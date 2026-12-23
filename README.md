# Git Config Sync

为 Obsidian 单独同步配置。笔记由其他工具管理。需要 Obsidian 1.11.4 或更高版本。

## 安装

如果配置仓库已包含本插件，克隆后即可使用，无需单独安装。

[下载仓库 ZIP](https://github.com/SilveryFlow/obsidian-git-config-sync/archive/refs/heads/main.zip) 并解压。将根目录中的 `main.js` 和 `manifest.json` 放入当前笔记库的 `.obsidian/plugins/git-config-sync/` 目录。在第三方插件列表刷新并启用 Git Config Sync。

## 接入配置仓库

- 桌面端已有独立 Git 配置仓库时，自动使用其 origin 和 main 分支。请先配置好本机 Git 认证。
- 手机或没有独立 Git 仓库的桌面端，填写 GitHub 仓库 owner/repo 和仅限该仓库的 Contents 读写令牌。令牌存入 Obsidian 密钥存储。仓库必须已有 main 分支。
- 只连接可信仓库。同步范围包含可执行的第三方插件代码。首次同步前请备份配置。若已有同名不同内容的文件，请先核对差异。API 模式下可连续点击两次恢复来应用远端版本，覆盖前的文件保存在插件目录的 backups 下。

## 使用

启动、返回前台和联网时检查同步。前台默认每 5 分钟同步一次，每 10 秒检查文件变化，检测到变化后等待 30 秒。可在设置里修改间隔或立即同步。应用挂起时不保证执行。部分设置和插件需要重新加载 Obsidian 才能生效。

同步常用核心设置、主题、CSS 片段、插件安装文件和部分插件设置。排除工作区、缓存、本插件和大多数插件私有数据。准确范围见 main.js 中的 safe。如需随配置仓库分发本插件，可直接提交 `plugins/git-config-sync/` 下的 `main.js` 和 `manifest.json`，忽略其余文件和备份。

## 开发与测试

main.js 为直接加载的 CommonJS 源码，无构建步骤。使用 Node.js 22+ 和 Git，在仓库根目录执行 node test.cjs。测试使用临时 Git 仓库和模拟 GitHub API，不需要真实凭据。手机端尚未实机验收。
