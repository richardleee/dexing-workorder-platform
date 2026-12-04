# 德行工单管理平台

依据《工单管理系统 PRD V1.2》实现的全栈可运行系统，覆盖设备新装 / 维护工单闭环与 SIM 卡全生命周期管理。前端为原生 HTML / CSS / JavaScript（零构建），后端为 Node.js 原生 HTTP + 内置 SQLite，整体零 npm 依赖，一个容器即可运行。

需求文档见 [`docs/工单管理系统PRD_V1.2.docx`](docs/工单管理系统PRD_V1.2.docx)。

## 功能范围

| 模块 | 已实现 |
|------|--------|
| 登录与账号 | 手机号登录、默认密码为手机号后 6 位、首次登录提示改密、5 次错误锁定 10 分钟、8 小时会话、修改密码 |
| 工单管理 | 自动编号 `WO-YYYYMMDD-NNNN`、日期默认当日、类别、可选指定工程师、企业与车牌、客户联系人、设备类别、运维需求；维修地点、**司机姓名与司机联系方式均为选填** |
| 派单规则 | 指定工程师 → 仅该工程师可见；不指定 → 公共待处理池，任一工程师可领取（服务端加锁、先到先得、领取后他人列表即时移除）；账号停用时名下待处理工单自动退回公共池 |
| 状态流转 | 待处理 → 已接收任务 → 已完成 / 已关闭 / 已取消，每条流转含必填校验；接收、不需要上门、作废、完成 |
| 工程师处理 | 指派给我 / 公共池分组、司机反馈（浏览器语音识别，可降级手输）、现场照片上传（1–9 张）、完成工单 |
| 查询统计 | 按完成日期、客户姓名、类别、状态、处理工程师组合筛选，分页，CSV 导出；完成率与平均处理时长 |
| SIM 卡 | 单张录入与批量导入（去重、整批回滚）、领用、工单中用 ICCID 后 4 位匹配、回收交回与客服确认、注销、台账与统计、CSV 导出 |
| 管理员 | 人员启用 / 停用、**手机号 / 姓名 / 角色 / 密码修改**（手机号需唯一，改号后旧号立即无法登录；禁止改自己角色；改手机号 / 密码 / 角色后旧会话失效）；设备类别与卡类别字典的**新增、改名、删除**（改名同事务同步更新历史工单 / SIM 卡，已被引用的取值禁止删除）；操作时间轴审计 |
| 页面布局 | 工单详情为单卡片分区 + 顶部摘要条 + 操作条，时间轴默认折叠，1440×900 一屏集中展示；工单录入三列紧凑表单；工单列表筛选栏单行、表格密行，筛选与表格收进同一卡片 |

## 快速启动（Docker，推荐）

```bash
docker compose up -d --build
# 浏览器打开 http://localhost:8088
docker compose logs -f app
docker compose down          # 停止；数据保留在 app-data 卷
docker compose down -v       # 停止并清空数据（谨慎）
```

数据通过命名卷 `app-data` 持久化，容器重建不丢数据。健康检查命中 `/api/health`。

默认映射 `8088:8080`：宿主侧用 8088，容器内固定 8080。若 8088 也被占用，可指定其他宿主端口：

```bash
HOST_PORT=18088 docker compose up -d --build
# 浏览器打开 http://localhost:18088
```

## 本地启动（不使用 Docker）

需要 Node.js ≥ 22.5。

```bash
mkdir -p data
npm start
# 浏览器打开 http://localhost:8088
```

本地直跑默认监听 8088（与 Docker 宿主端口一致，避开常被占用的 8080）；如需改动：`PORT=9090 npm start`。
数据库默认落在 `./data/dexing.db`，首次启动自动建表并写入演示数据。

## 演示账号

密码均为**各自手机号后 6 位**（例如 `13800138001` 的密码是 `138001`）。首次登录会提示修改密码。

| 手机号 | 初始密码 | 角色 | 说明 |
|--------|----------|------|------|
| 13800138001 | 138001 | 客服 | 工单录入、指定工程师、查询导出、SIM 卡入库与领用登记、回收接收、注销 |
| 13800138002 | 138002 | 安装工程师 | 李工，接收工单、语音反馈、拍照完成、领用与使用 SIM 卡 |
| 13800138003 | 138003 | 安装工程师 | 王工，用于验证公共池并发领取与指派隔离 |
| 13800138004 | 138004 | 系统管理员 | 账号管理、字典维护、审计 |

> 以上为演示种子数据，仅用于本地体验。生产环境请清空种子数据并强制首次改密。

## 目录结构

```
.
├── Dockerfile              # 单容器镜像（node:22-alpine）
├── docker-compose.yml      # 服务 + 持久化卷
├── package.json            # 零依赖，仅启动脚本
├── server/
│   ├── index.js            # HTTP 服务、静态托管、路由分发
│   ├── db.js               # 建表、索引、种子数据
│   ├── api.js              # 全部 REST 接口与业务规则
│   └── util.js             # 响应、鉴权、哈希、编号、CSV
├── public/
│   ├── index.html          # 单页应用外壳
│   ├── css/app.css         # 响应式样式
│   └── js/{api,views,app}.js
├── scripts/
│   ├── smoke-test.js       # 端到端冒烟测试（Node 内置 fetch，零依赖）
│   └── render-check.js     # 前端视图模板渲染自检（Node vm 沙箱）
├── docs/                   # 需求文档
└── data/                   # 运行时数据库与上传图片（已忽略）
```

## API 概览

所有业务接口需带 `Authorization: Bearer <token>`（登录接口除外）。

| 分组 | 主要接口 |
|------|----------|
| 认证 | `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`、`POST /api/auth/password` |
| 元数据 | `GET /api/meta`（当前用户、字典、工程师列表、概览） |
| 工单 | `GET/POST /api/workorders`、`GET/PATCH /api/workorders/:id`、`POST /api/workorders/:id/{claim,receive,close,cancel,complete,photos,use-sim,release-sim}`、`GET /api/workorders/export` |
| SIM 卡 | `GET/POST /api/simcards`、`GET /api/simcards/mine`、`POST /api/simcards/{import,issue,return,confirm-return,cancel}`、`GET /api/simcards/export` |
| 管理 | `GET/POST /api/users`、`PATCH /api/users/:id`、`POST /api/users/:id/toggle`、`GET/POST /api/dicts`、`PATCH/DELETE /api/dicts/:id`、`GET /api/stats` |
| 运维 | `GET /api/health` |

工单列表支持 `view=pending|public|mine|done` 分组，以及 `keyword / customer / category / status / doneFrom / doneTo / assigneeId / page / pageSize` 组合筛选。

## 实现说明与边界

- **零依赖**：使用 Node 内置 `http`、`crypto`、`node:sqlite`，`docker build` 阶段无需联网安装依赖。
- **并发领取**：`UPDATE ... WHERE assignee_id IS NULL AND status='待处理'` 以影响行数判定成功，SQLite 单写串行保证先到先得。
- **密码**：`scrypt` 加盐哈希存储，接口不返回任何密码字段。
- **照片**：前端压缩后以 dataURL 提交，服务端落盘到 `data/uploads/`，数据库仅存相对路径。
- **语音识别**：优先使用浏览器 `SpeechRecognition`；不支持或拒绝授权时自动降级为手动输入，转写结果始终可编辑，不自动改变工单状态。
- **选填字段**：司机姓名 / 联系方式不参与必填校验，未填写时以空字符串入库（避免在已有 SQLite 库上做 NOT NULL 约束迁移），详情与列表统一显示「—」。
- **字典改名**：`PATCH /api/dicts/:id` 在单个事务内更新字典表与所有引用旧取值的工单 / SIM 卡，保证下拉选项与历史数据一致；有引用时 `DELETE` 返回 409。
- **人员编辑**：`PATCH /api/users/:id` 仅管理员可用，支持手机号、姓名、角色、新密码（留空不改）。手机号需为 1 开头的 11 位且全局唯一，改号后须用新号登录、**密码不会自动随之变化**（编辑弹窗提供「按当前手机号填入初始密码」按钮，可一键同步为后 6 位）；禁止修改自己的角色。改手机号 / 密码 / 角色后失效该用户其他会话（管理员改自己信息时保留当前会话）；角色由安装工程师改为其他时，名下「待处理」工单自动退回公共池，「已接收任务」工单保留由客服改派。
- **紧凑布局**：详情、录入、列表三个工单页共用 `.compact-*` / `.wo-*` 样式；时间轴超过 3 条自动折叠，手机端三列表单降为单列。
- **演示边界**：未接入短信推送、流量监控、备件与结算；未实现对象存储、审计日志归档与细粒度权限策略。上线前需补充 HTTPS、速率限制、备份策略与生产密钥管理。

## 自测

服务启动后运行（脚本使用 Node 内置 `fetch`，无需额外依赖）：

```bash
node scripts/smoke-test.js          # 端到端接口测试，需先启动服务
# 指向其他地址
BASE_URL=http://127.0.0.1:18088 node scripts/smoke-test.js
node scripts/render-check.js        # 前端模板渲染自检，23 项，无需服务
```

`smoke-test.js` 共 53 项断言，覆盖：健康检查与静态页、四类角色登录、工单自动编号、
**司机字段留空可创建 / 可清空**、公共池可见性、**两人并发领取仅一人成功（TC-13）**、
接收 / 不需要上门 / 完成 / 作废、ICCID 后 4 位匹配使用、照片上传与访问、
工单终结 SIM 自动置「已使用」、作废回退「已领用」、
**停用工程师待处理工单退回公共池（TC-14）**、统计与 CSV 导出、角色权限隔离，
以及**字典查询 / 新增 / 改名同步历史数据 / 引用保护删除**、
**人员手机号 / 姓名 / 角色 / 密码修改、新密码生效与旧密码失效、改号后新号可登录旧号失效、手机号重复与格式校验、角色变更退回公共池、禁止改自己角色**。

无头 Chrome（CDP）另做 15 项页面验收：1440×900 下工单详情与录入页一屏可见、
列表筛选栏单行、时间轴折叠展开、字典改名 / 删除弹窗、390px 手机视口无横向溢出。

## 版本管理

远程仓库：https://github.com/richardleee/dexing-workorder-platform （私有，主分支 `main`）。
提交前请确认 `data/`、`*.db`、`.env` 已被 `.gitignore` 排除。
