# 译笔工作台 · 前端

多智能体翻译与审校系统的 PC 工作台，建议窗口宽度至少 1024 px。Vue 3 + Vite + 原生 CSS，无 UI 框架、无 Pinia。

## 运行

```bash
npm install
npm run dev      # http://127.0.0.1:5273
npm run build    # 产物输出到 dist/
npm test         # 前端回归测试
# 在项目根目录：node tests/browser/workbench-smoke.mjs（先构建 dist，需 Edge 或 Chrome）
```

开发环境由 `vite.config.js` 的 `/api` 代理转发到后端 `http://127.0.0.1:8001`；
生产部署时前后端同源即可，无需修改前端代码（可用 `VITE_API_BASE` 覆盖前缀）。

## 界面和源码

- `src/App.vue`：任务选择、SSE、状态同步，以及审核、重试和导出操作。
- `src/components/BilingualPanel.vue`：并排 / 上下对照；待审核时可直接编辑译文。没有可靠的段落对应关系时按整篇显示。
- `src/components/ReviewIssues.vue`、`GlossaryPanel.vue`：按需展开；只有可验证的段落 ID 提供定位链接。
- `src/components/StageTimeline.vue`：正文上方展示节点状态；展开可看节点分工、主控实际分支和模型路由记录。模型路由记录只从新执行的节点获得，历史任务缺少记录时不会猜测。
- `src/utils/workbench.js`：译文对齐、状态动作和审核请求转换；`tests/` 覆盖这些契约。

## 交互与状态

- 新任务默认「自动定稿」。选择「人工确认后定稿」时，系统保留译文并暂停，直到用户提交通过或打回；在译文区可直接编辑。


- 列表每 6s 静默轮询（仅当存在运行中任务且页面可见），SSE 负责单任务实时进度。
- SSE 断线后按 1s→8s 退避重连；30s 无任何数据视为半开连接，主动重连；重连成功后补拉一次详情。
- `done / failed / waiting_human` 视为稳定态：关闭 SSE，等待重试或人工操作后重新订阅。
- 删除、打回等破坏性操作均为两步确认，不使用 `alert`。

## 后端契约对接说明（已按 8001 真实后端实现校准）

- 列表项用 `id`（数字），详情用 `task_id`；前端内部统一转字符串 id 对齐 SSE。
- 状态取值：`pending / running / waiting_human / done / failed`；阶段取值：`init / terminology / translate / review / polish / human_review / final(ize)`，并兼容 `translated / reviewed / polished` 等完成态别名。
- SSE 为具名事件 `event: progress`（不是默认 message），已同时监听具名事件与默认 message。
- 时间为后端本地时间字符串 `YYYY-MM-DD HH:mm:ss` 与带时区 ISO 混用，前端统一解析。
- `POST /api/tasks` 以 `application/x-www-form-urlencoded` 提交；`source_lang` / `target_lang` 传可读语言名（`中文` / `English`），因为后端会直接写入提示词与落库展示；`enable_human_review` 传 `"true"`/`"false"`。
- `POST /api/tasks/{id}/resume` 提交 JSON `{approved, translation_revision, edited_translation?, comment?}`；`translation_revision` 取自当前任务详情；过期或重复提交返回 409。`edited_translation` 为整篇译文（前端按段落以空行拼接）。
- `POST /api/tasks/{id}/glossary` 提交 `{glossary:[{term,translation,note}]}`，术语与译文均必填（后端模型约束），前端保存前校验。
- `review.issues` 为字符串数组，评分与分段字段兼容对象/字符串两种形态。
- 导出通过浏览器直接访问 `/api/tasks/{id}/export?fmt=md|docx` 触发下载。
- 部署：`npm run build` 后把 `dist/` 交给后端 `StaticFiles` 单端口托管，接口同源无需改配置。