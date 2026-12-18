# 技能（dsh-skills-engine）

Managed skills for DSH: a **Skill** button beside the composer with a searchable dropdown, import from folder / zip / markdown, a "My Skills" manager, and explicit-only invocation — plus agent tools to install, create, and list managed skills. Native skill directories are never touched.

在 DSH 输入框的「图片」按钮右侧增加一个同款玻璃质感的 **「技能」** 按钮，用来管理你自己的自定义技能。

![Skill dropdown beside the composer](assets/screenshot-dropdown.png)

![My Skills manager](assets/screenshot-my-skills.png)

![Import skill](assets/screenshot-import.png)


## Install / 安装

- 从 npm（发布后）：`dsh plugin add dsh-skills-engine`
- 从源码：克隆或下载本仓库，在 DSH 插件管理中选择 **添加插件** 指向本目录。

- **技能下拉**：按名称/描述搜索、钉选、点选后把技能标签插入输入框。
- **添加更多技能**：导入文件夹、`.zip` 或单个 `.md` 文件。
- **我的技能**：3 列卡片，启用/停用、永久删除。
- **Agent 安装/创建**：让 Agent 从 GitHub 仓库、ZIP、`.md`、本地文件夹安装，或者直接创建技能。

## 存储位置

所有受管技能都在全局目录：

```
~/.dsh/技能/
  my-skill/
    SKILL.md
    references/...
```

插件状态（启用/钉选）在 `~/.dsh/.dsh-skills-engine/state.json`。

**原生技能目录**（`~/.dsh/skills`、`~/.agents/skills`、项目 `.dsh/skills` 等）不会被本插件列出、移动、修改或删除。两者是独立的两套技能。

## 显式引用（重要）

受管技能是**显式引用型**：

- 模型侧的 skill 工具不会自动发现或调用它们（`modelInvocable: false`）；
- 只有用户在输入框点选技能标签（或输入 `/技能名`）时，运行时才会把技能正文加载给模型（`userInvocable: true`）；
- 从下拉框点选技能只会插入标签，**不会自动发送消息**。

## 导入规则

- 文件夹 / `.zip`：必须包含 `SKILL.md`；
- 单独选择 `.md`：`SKILL.md` 里必须有 YAML frontmatter 的 `name` 和 `description`；
- `name` 必须是 kebab-case（小写字母、数字和连字符，例如 `my-skill`）；
- 一次只能导入一个技能；
- 如果技能名与原生技能同名，会拒绝导入并提示改名，避免 `/技能名` 命中原生技能；
- 同名受管技能：默认提示冲突；确认「覆盖安装」会**永久删除**旧版本后替换；
- 删除技能也是**永久删除**，无法恢复；
- 不提供安全管理/风险扫描/「非高风险自动安装」之类的选项；只做格式、路径、大小等基础校验。

导入大小限制：单文件 100 MB、总大小 100 MB、文件数 2000；ZIP 文件 100 MB（解压后 200 MB）。ZIP 只支持 stored/deflate，不支持加密或 ZIP64。

## Agent 工具

- `skills_engine_install`：从 GitHub 仓库/子目录、直接 ZIP URL、直接 `.md`/`SKILL.md` URL、本地文件夹/zip/md 安装。仓库里有多个技能时用 `subpath` 指定；默认不覆盖同名技能（`overwrite: true` 才覆盖）。
- `skills_engine_create`：直接创建技能（name / description / content / 可选 whenToUse / 文本资源）。
- `skills_engine_list`：列出受管技能（不含原生技能）。

安装/创建完成后，技能会出现在「技能」下拉和「我的技能」中。

## 手动安装（可选）

除了 UI 和 Agent 工具，也可以手动把技能文件夹放进 `~/.dsh/技能/<name>/`，确保里面有合法的 `SKILL.md`。重新打开技能下拉即可看到。

## 卸载

在插件管理中禁用/卸载 `dsh-skills-engine` 即可。已有的 `~/.dsh/技能` 数据会保留，不会自动删除。

## 开发说明

- Host 入口：`index.js`，纯 Node 内置模块；
- Client 入口：`client.js`，只使用宿主提供的 `react` / `react-dom`；
- 数据/导入/解包：`lib/`；
- 没有第三方运行时依赖。
