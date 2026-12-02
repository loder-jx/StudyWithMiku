# VPS + Cloudflare 详细部署指南

本文对应当前仓库的多人自习室实现。**Cloudflare Pages 托管主站，Cloudflare Worker + Durable Object 管理房间**，无需中继即可通过 WebRTC 直连。后续 VPS、coturn 和流量保护章节是可选部署方案；仅使用 Cloudflare 时可以跳过。

所有域名、IP、密钥示例均需替换。下面 VPS 命令以 **Ubuntu 24.04、具有 sudo 权限的用户、项目目录 `/opt/study-with-miku`** 为例；Windows 上的 npm/Wrangler 命令在项目根目录执行。本文是操作指南，不代表已经发布到你的账号或服务器。真实环境待验收项目见 [验证记录](VALIDATION.md)。

## 已有 Cloudflare 部署：更新房间功能（无需中继）

适用于前端已使用 **Pages Git 集成**、后端通过 **`npm run deploy:room`** 发布的站点。建议先更新 Worker，再更新前端，避免新前端暂时找不到房间接口。

1. 在项目根目录安装锁定依赖，并发布房间 Worker：

   ```sh
   npm ci
   npm run deploy:room
   ```

   Wrangler 使用当前的 `wrangler-room.toml`。保留现有 `name`、`STUDY_ROOM` 绑定、`StudyRoom` 类名及 `v1` migration，不要删除或重建 Durable Object。本次无需增加 D1、KV 命名空间、绑定或 Secrets，也无需手动执行数据库迁移。现有 SQLite Durable Object 会自动创建 `room_states` 表，并在首次处理请求时迁移旧 `friends` 房间的数据。旧邀请链接和管理员邀请命令继续对应旧房间；该兼容房间不在大厅显示，也不受新建房间的 7 天销毁规则约束。旧版 Worker 不读取新表，因此迁移后不要直接回滚到旧版 Worker。

2. 确认 Pages 项目的生产环境配置仍然正确：

   | 设置 | 值 |
   |---|---|
   | 构建命令 | `npm run build` |
   | 构建输出目录 | `dist` |
   | Node.js | `22.12.0` 或更新的兼容版本 |
   | `VITE_ROOM_API` | 当前房间 Worker 的 HTTPS origin，不加 `/api` |

   保留已有 `VITE_METING_API` 等前端配置。Worker 的 `ALLOWED_ORIGINS` 应包含实际访问的 Pages 域名和自定义域名，origin 不加末尾 `/`。若此前已配置正确，这些环境变量不需要修改。前端不要配置房主管理凭证或 `ADMIN_SECRET`。

3. 在本地查看并提交要发布的代码，将提交推送到 Pages 项目配置的生产分支。Pages Git 集成会自动执行构建并发布 `dist`；不需要手动上传 `dist`，也不需要运行 `wrangler pages deploy`。本地执行 `npm run build` 只会生成产物，不会更新线上 Pages。

4. 等 Pages 部署成功后，关闭此站点的所有旧标签页并重新打开，让已有 PWA 缓存切换版本。如果仍显示旧界面，可在浏览器开发者工具的 Application → Service Workers 中注销该站点的旧 Service Worker 后刷新。不要使用「清除网站数据」，否则本地房主身份、学习记录和待办会丢失。

当前仅直连时，继续保留 `STUN_URL`；无需配置 `TURN_URLS`、`TURN_SECRET`、`RELAY_STATUS_URL` 或 VPS。Worker 只处理房间、聊天和信令，不转发音视频；本次功能不会改变现有直连方式。

### 新房间的使用和存储规则

- **设置 → 房间设置**：填写名称并选择公开或私密后创建。创建后可查看/复制 8 位房间号、邀请凭证和邀请链接，修改可见性、进入房间或确认销毁。
- **设置 → 房间大厅**或多人自习浮窗的**房间大厅**：查看公开房间和在线人数，支持刷新、分页以及按房间号加入。私密房间不出现在公开列表中。
- 公开房间凭房间号即可加入；私密房间需要房间号及邀请凭证，或之前用有效凭证建立的未过期会话。新邀请链接格式为 `/#room=12345678&invite=...`，兑换成功后从地址栏移除凭证。会话最长 24 小时。
- 改为私密时，之前仅通过公开入口加入的会话失效，相应成员离开；持有有效邀请的会话可继续使用。销毁房间会断开该房间的所有连接，并删除该房间的状态、会话和聊天。
- 房间号、名称、可见性、时间信息、房主凭证及邀请凭证存于当前站点和后端地址对应的浏览器 `localStorage`，房间会话存于 `sessionStorage`。同一浏览器的标签页共享房主身份，后端也按该身份限制只能拥有一个房间，并支持重复创建请求恢复原房间。
- 本项目没有登录账号，因此不能跨设备、浏览器或清除存储后的新身份识别同一自然人。清除站点数据会丢失原房间的管理权；换到不同前端域名或后端地址也不会自动迁移本地身份。
- 为实现跨浏览器大厅、权限校验和离线销毁，后端仍保留必要的房间登记、房主/邀请凭证的摘要、会话、聊天和信令状态。Cloudflare 使用现有 SQLite Durable Object 的独立房间记录；本地 Node 适配器使用 `ROOM_STATE_FILE`。所有新房间的数据、成员和信令按房间号隔离。
- 从创建时间或最后一个有效成员在线的时间起，连续闲置 7 天自动销毁；有人在线时保持活跃。仅查看大厅、刷新设置、兑换但未连接的会话或修改可见性不会延长寿命。Worker alarm 自动清理，访问接口也会清理过期房间，即使房主关闭网页也生效。销毁后同一身份可再创建一个房间。
- 每个房间最多 6 人；聊天沿用最近 100 条且不超过 7 天的策略。公开大厅每页最多 50 个房间、可见时每 30 秒刷新。当前共享目录最多登记 1000 个新房间。

本次开发仅执行前端生产构建与 Worker `--dry-run` 打包，不执行单元、浏览器或实机测试，也不自动发布到 Cloudflare。

## 目录

1. [部署结构与域名规划](#1-部署结构与域名规划)
2. [环境变量究竟放在哪里](#2-环境变量究竟放在哪里)
3. [准备 VPS 和 DNS](#3-准备-vps-和-dns)
4. [配置 VPS 的 deploy/.env](#4-配置-vps-的-deployenv)
5. [签发和续签 TURN 证书](#5-签发和续签-turn-证书)
6. [启动 VPS 服务和流量守护](#6-启动-vps-服务和流量守护)
7. [部署 Cloudflare Worker](#7-部署-cloudflare-worker)
8. [部署 Cloudflare Pages](#8-部署-cloudflare-pages)
9. [创建和撤销邀请](#9-创建和撤销邀请)
10. [逐项验收与排错](#10-逐项验收与排错)
11. [流量配额设置与维护](#11-流量配额设置与维护)
12. [更新备份与切换 VPS](#12-更新备份与切换-vps)
13. [本地开发与测试](#13-本地开发与测试)

## 1. 部署结构与域名规划

```text
用户浏览器 ── HTTPS ── Cloudflare Pages（页面）
     │
     ├── HTTPS / WSS ── Worker + Durable Object（邀请、成员、信令、文字）
     │                         │
     │                         └── HTTPS ── VPS 配额状态接口
     │
     ├── WebRTC 直连 ── 其他用户浏览器（视频 + 语音）
     │
     └── TURN ── VPS coturn ── 其他用户（语音直连失败时）
```

Worker 不转发音视频。视频连接不配置 TURN；语音可以使用 TURN。Cloudflare 普通 HTTP 代理或 Tunnel 不能直接替代这里的 UDP TURN 服务。

建议预留以下域名：

| 用途 | 本文示例 | 指向哪里 | Cloudflare 代理设置 |
|---|---|---|---|
| 主站 | `study.example.com` | Pages 项目 | 通过 Pages「自定义域」添加，按平台指引配置 |
| 主信令 | `api-study.example.com` | Worker | 通过 Worker「自定义域」添加，不填 VPS IP |
| 语音中继 | `turn.example.com` | VPS 公网 IPv4 | **DNS only，灰云** |
| 中继状态 | `relay-status.example.com` | VPS 公网 IPv4 | 建议先用 DNS only，便于验证源站 HTTPS |
| VPS 备用站 | `study-vps.example.com` | VPS 公网 IPv4 | 建议先用 DNS only |

没有主站自定义域时，可先使用 `<项目名>.pages.dev`；Worker 可使用 `<worker名>.<账号子域>.workers.dev`。但 VPS 的 TURN TLS 和 Caddy HTTPS 仍需要可用域名。

推荐先只配置 IPv4。未配置和验证 IPv6 前，不发布 VPS 服务的 AAAA 记录。若 VPS 位于 NAT 后，`TURN_PUBLIC_IP` 和端口映射需要按实际网络额外配置；本指南默认 VPS 网卡直接具有公网 IPv4。

## 2. 环境变量究竟放在哪里

这四个位置用途不同，**修改其中一个不会自动修改其余位置**。

| 位置 | 谁读取 | 用途 | 改完如何生效 |
|---|---|---|---|
| 项目根目录 `.env` | 本地 Vite、`npm run dev:server`、`npm run invite` | 本地开发、管理线上邀请 | 重启本地服务；邀请命令下次执行直接读取 |
| VPS `deploy/.env` | Compose、Caddy、Node、coturn、systemd 配额守护 | VPS 运行配置 | 按服务重新创建容器或重启守护，见第 12 节 |
| `wrangler-room.toml` 的 `[vars]` 与 Worker Secrets | Cloudflare Worker | 线上主信令配置 | 重新部署 Worker；Secrets 用 Wrangler 单独设置 |
| Pages 项目的构建环境变量 | Vite 构建 | 把信令 URL 写入前端 JS | **重新构建并部署 Pages** |

### 2.1 哪些值必须一致

| 配置关系 | 要求 |
|---|---|
| Pages 的 `VITE_ROOM_API` ↔ Worker 地址 | 必须指向实际可访问的 Worker origin，不加 `/api` |
| Worker 的 `ALLOWED_ORIGINS` ↔ 浏览器主站地址 | 必须包含完整 origin，例如 `https://study.example.com`，不带路径或末尾 `/` |
| Worker 的 `TURN_SECRET` ↔ VPS 的 `TURN_SECRET` | **必须完全一致**，否则 TURN 鉴权失败 |
| Worker 的 `RELAY_STATUS_SECRET` ↔ VPS 同名变量 | **必须完全一致**，否则 Worker 无法读取状态 |
| Worker 的 `RELAY_STATUS_URL` ↔ VPS 状态域名 | 必须包含 `/status`，例如 `https://relay-status.example.com/status` |
| `TURN_URLS` ↔ TURN DNS、证书和监听端口 | 域名、协议、端口均需对应 |
| 管理电脑 `.env` 的 `ADMIN_SECRET` ↔ 当前目标后端 | 管理 Worker 时填 Worker 的密钥；管理备用 Node 后端时填 VPS 的密钥 |

`VITE_` 开头的变量会进入公开前端代码，**只能放公开信息**。不要把管理员密钥、TURN 共享密钥或 Cloudflare API Token 命名为 `VITE_*`。

### 2.2 生成密钥与书写规则

用 Node.js 生成一个 64 位十六进制随机字符串：

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

或在 VPS 上：

```sh
openssl rand -hex 32
```

分别为 Worker 管理员、VPS 管理员、TURN、状态接口生成独立密钥。只有上表指定的共享关系需要复制同一个值。管理员密钥代码要求至少 32 字符；统一使用上述 64 位十六进制值即可。

`deploy/.env` 同时被 Compose 和 systemd 读取，因此使用简单 `KEY=value` 格式：不写 `export`，不使用 `${OTHER_VARIABLE}` 引用，不在值后添加行内注释，逗号分隔列表不加空格。用纯十六进制密钥可避免 `$` 插值等问题。

不要把真实 `.env`、证书私钥或 DNS API Token 提交到 Git。`docker compose config` 的完整输出可能包含展开后的密钥，分享排错日志时不要粘贴它；只检查语法可用 `config --quiet`。

## 3. 准备 VPS 和 DNS

### 3.1 硬件与软件

- 建议先从 2 vCPU、2GB 内存的 Linux VPS 起步；实际资源和网络质量以上线测试为准。
- 需要公网 IPv4、可开放 UDP、供应商允许 TURN、每月流量规则明确。
- VPS 不做视频转码，不需要 GPU。
- 构建前端时会安装 Node 依赖，预留数 GB 磁盘。Docker 构建较慢时可在其他机器构建镜像再传入。

安装基础工具：

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl python3 tzdata nftables certbot python3-certbot-dns-cloudflare
```

安装 Docker Engine 与 Compose 插件。已有 Docker 的服务器先检查版本，不要重复替换安装源：

```sh
docker --version
docker compose version
```

如果尚未安装，Ubuntu 可按以下官方软件源方式安装：

```sh
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

Debian 等其他系统请使用相应的 [Docker 官方安装说明](https://docs.docker.com/engine/install/)，不要套用 Ubuntu 软件源。

### 3.2 上传当前修改后的项目

VPS 必须拿到**本分支修改后的完整源码**，不是 README 中原作者仓库的旧版本。把当前代码提交至你自己的仓库后克隆，或者用 SFTP/SCP 上传。目录应满足：

```text
/opt/study-with-miku/
├── package.json
├── package-lock.json
├── src/
├── public/
├── server/
├── workers/
└── deploy/
    ├── compose.yml
    ├── Dockerfile
    ├── Caddyfile
    ├── .env.example
    ├── quota-guard.py
    └── miku-quota.service
```

不必上传本地 `node_modules`、`dist`、`.wrangler` 和 `test-results`。如使用其他项目路径，需要同步修改 `deploy/miku-quota.service` 中的三个 `/opt/study-with-miku` 路径。

### 3.3 配置 DNS 和端口

在 Cloudflare DNS 添加 `turn`、`relay-status`、`study-vps` 三条 A 记录指向 VPS 公网 IP；先全部设为 DNS only。主站和 Worker 的域名后续从各自产品控制台绑定。

同时检查供应商安全组和主机防火墙：

| 端口 | 协议 | 是否公开 | 用途 |
|---|---|---|---|
| 实际 SSH 端口 | TCP | 按原访问规则保留 | 管理服务器 |
| 80 | TCP | 是 | Caddy HTTP 跳转、证书验证 |
| 443 | TCP | 是 | 备用网页和状态接口 HTTPS |
| 3478 | UDP + TCP | 是 | TURN/STUN |
| 5349 | TCP | 是 | TURN over TLS |
| 49160–49260 | UDP | 是 | TURN 分配的媒体端口 |
| 8787 | TCP | 否 | Node 信令，只发布到 loopback |
| 8790 | TCP | 否 | 配额状态，只监听 loopback |

若已经使用 UFW，可添加：

```sh
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 3478/udp
sudo ufw allow 3478/tcp
sudo ufw allow 5349/tcp
sudo ufw allow 49160:49260/udp
sudo ufw status
```

不要在未确认 SSH 放行前启用或重置防火墙。若已有其他防火墙，使用其现有规则体系；不要执行全局 `nft flush ruleset`。本项目的 quota 表提供流量限制，不代替服务器完整的访问控制规则。

确认公网网卡名称：

```sh
ip route get 1.1.1.1
ip -br addr
```

例如输出 `dev ens3`，后续 `QUOTA_INTERFACES` 就填 `ens3`，不能照抄示例中的 `eth0`。

## 4. 配置 VPS 的 deploy/.env

### 4.1 创建配置文件

```sh
cd /opt/study-with-miku
sudo cp -n deploy/.env.example deploy/.env
sudo chmod 600 deploy/.env
sudo nano deploy/.env
```

`cp -n` 避免覆盖已有配置。混合部署可以从下面这一份开始：

```dotenv
# VPS 的备用站点；主站 study.example.com 留给 Pages
SITE_DOMAIN=study-vps.example.com
RELAY_STATUS_DOMAIN=relay-status.example.com

# 备用 Node 信令的来源白名单
ALLOWED_ORIGINS=https://study-vps.example.com,https://study.example.com
ADMIN_SECRET=替换为VPS管理员的64位随机十六进制密钥

# 必须与 Cloudflare Worker 对应配置一致
TURN_SECRET=替换为TURN的64位随机十六进制共享密钥
TURN_REALM=turn.example.com
TURN_PUBLIC_IP=替换为VPS真实公网IPv4
TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp
RELAY_STATUS_URL=https://relay-status.example.com/status
RELAY_STATUS_SECRET=替换为状态接口的64位随机十六进制共享密钥

# 按实际网卡、账期、已用量填写
QUOTA_INTERFACES=ens3
QUOTA_RESET_DAY=1
QUOTA_TIMEZONE=Asia/Shanghai
QUOTA_WARN_BYTES=1500000000000
QUOTA_STOP_BYTES=1800000000000
QUOTA_INITIAL_BYTES=0
QUOTA_STATE_FILE=/var/lib/miku-quota/state.json
QUOTA_RECOVERY_RESERVE_BYTES=64000000
```

上面的中文占位值必须替换。`QUOTA_INITIAL_BYTES=0` 仅适用于当前账期确实还没有计费用量的情况；例如供应商显示已用 120GB，应改为 `120000000000`，并核对该显示是否双向合计。

### 4.2 每个变量的意义

| 变量 | 由谁读取 | 填写方法与影响 |
|---|---|---|
| `SITE_DOMAIN` | Caddy | VPS 网页域名，只填主机名，不加 `https://` 或路径。混合部署填备用域名；全 VPS 部署可填主站域名 |
| `RELAY_STATUS_DOMAIN` | Caddy | 配额状态的 HTTPS 域名。它不等于 TURN 域名，也不是 Worker 域名 |
| `VITE_METING_API` | VPS 网页镜像构建 | 可选的公开 Meting API URL，用于网易云/QQ 音乐歌单。为空时用本地音乐；修改后重新构建 web 镜像，不是仅重启容器 |
| `ALLOWED_ORIGINS` | Node 信令 | 允许访问备用信令的网页 origin，逗号分隔。例如 `https://study-vps.example.com`；协议或端口不同也算不同 origin |
| `ADMIN_SECRET` | Node 管理接口 | 备用后端创建/撤销邀请的密钥；可以且建议不同于 Worker 管理密钥 |
| `TURN_SECRET` | coturn、Node | 为临时 TURN 账号计算 HMAC 的共享密钥；Worker 也必须设置相同值，不是用户手工输入的通话密码 |
| `TURN_REALM` | coturn | TURN 认证 realm，建议填 TURN 域名；不用加协议 |
| `TURN_PUBLIC_IP` | coturn | 真实公网 IPv4，不能填 Cloudflare CDN IP、私网 IP 或域名 |
| `TURN_URLS` | Node；另需复制给 Worker | 浏览器可使用的 TURN 连接地址；当前固定配置使用 UDP/TCP 3478 和 TLS/TCP 5349 |
| `RELAY_STATUS_URL` | Node；另需复制给 Worker | 包含 `/status` 的完整 HTTPS URL，用于判断是否允许签发 TURN 凭证 |
| `RELAY_STATUS_SECRET` | 配额守护、Node；另需复制给 Worker | 状态接口 Bearer 密钥，独立于 `TURN_SECRET` |
| `QUOTA_INTERFACES` | 配额守护 | 计量公网流量的网卡列表，如 `ens3` 或 `eth0,eth1`，不得有空格。不要填 lo、docker0、veth 或重复计费的桥接接口 |
| `QUOTA_RESET_DAY` | 配额守护 | 每月重置日，当前代码仅支持整数 **1–28**；不是任意 30 天滚动周期 |
| `QUOTA_TIMEZONE` | 配额守护 | 账期时区，默认 `Asia/Shanghai`；供应商按 UTC 结算时可改为 `UTC` |
| `QUOTA_WARN_BYTES` | 配额守护 | 告警阈值，整数 bytes，默认 1.5×10¹²；仅写日志，不自动发邮件 |
| `QUOTA_STOP_BYTES` | 配额守护 | 停止 TURN 的阈值，默认 1.8×10¹²；必须大于告警阈值 |
| `QUOTA_INITIAL_BYTES` | 配额守护首次初始化 | 本账期启动守护之前已经使用的流量；状态文件存在后修改此变量不会覆盖历史计数 |
| `QUOTA_STATE_FILE` | 配额守护 | 主机上的持久化配额文件，使用绝对路径；它不在 Docker volume 内 |
| `QUOTA_RECOVERY_RESERVE_BYTES` | 配额守护 | 为两次持久化之间的崩溃恢复预留余量；默认 64MB，不是额外赠送的流量 |

当前 Compose 已为 `signal` 固定 `HOST=0.0.0.0` 和 `ROOM_STATE_FILE=/data/room.json`。容器只通过主机 `127.0.0.1:8787` 发布；**不要在 `deploy/.env` 随意修改 `PORT`**，否则会与端口映射/Caddy 配置不一致。

当前 Docker 构建只显式传入音乐接口 `VITE_METING_API`，并且忽略根 `.env`。所以在 `deploy/.env` 添加 `VITE_ROOM_API` **不会改变 Docker 构建的网页**。VPS 备用网页按默认同源 `/api` 访问本机 Node，这正是这里需要的行为。

如需在线歌单，配置自己的 Meting 兼容接口，例如 `VITE_METING_API=https://music-api.example.com/api`。接口需要允许网页跨域访问，并返回原版所需的歌曲列表（标题、作者、可播放 URL、封面、可选歌词）。这不是网易云或 QQ 的网页链接，也不是房间 Worker 地址。该 URL 会进入公开前端代码，不能携带私密 API Token。配置后运行 `docker compose --env-file deploy/.env -f deploy/compose.yml up -d --build web` 重建网页。

## 5. 签发和续签 TURN 证书

Caddy 会自动为备用网页和状态域名管理 HTTPS。coturn 的证书则需要单独准备，而且必须是浏览器信任的公开 CA 证书；**不要用 Cloudflare Origin CA 证书代替 TURN 的公网证书**。

### 5.1 创建 Cloudflare DNS API Token

在 Cloudflare 账号中创建 API Token，将权限限定到 `example.com` 这个 zone，授予 DNS 编辑和该 zone 的读取权限，供 Certbot DNS 插件创建 ACME TXT 记录。使用专用 Token，不需要 Global API Key，也不需要把此 Token 写入项目 `.env`。

在 VPS 保存：

```sh
sudo install -m 700 -d /root/.secrets/certbot
sudo nano /root/.secrets/certbot/cloudflare.ini
```

内容：

```ini
dns_cloudflare_api_token = 替换为Cloudflare专用DNS_API_Token
```

```sh
sudo chmod 600 /root/.secrets/certbot/cloudflare.ini
sudo certbot certonly \
  --dns-cloudflare \
  --dns-cloudflare-credentials /root/.secrets/certbot/cloudflare.ini \
  --dns-cloudflare-propagation-seconds 60 \
  --cert-name turn.example.com \
  -d turn.example.com
```

按 Certbot 提示填写联系邮箱和接受服务条款。签发后应存在：

```text
/etc/letsencrypt/live/turn.example.com/fullchain.pem
/etc/letsencrypt/live/turn.example.com/privkey.pem
```

### 5.2 安装证书与续签 hook

先下载镜像并查看运行身份：

```sh
sudo docker pull coturn/coturn:4.6.3
sudo docker run --rm --entrypoint id coturn/coturn:4.6.3
sudo install -d -m 755 /opt/study-with-miku/deploy/certs
```

创建 `/etc/letsencrypt/renewal-hooks/deploy/miku-turn-cert.sh`，内容如下。若更换域名或项目目录，修改脚本里的两个固定路径：

```sh
#!/bin/sh
set -eu
EXPECTED_LINEAGE=/etc/letsencrypt/live/turn.example.com
LINEAGE=${RENEWED_LINEAGE:-$EXPECTED_LINEAGE}
[ "$LINEAGE" = "$EXPECTED_LINEAGE" ] || exit 0
TARGET=/opt/study-with-miku/deploy/certs
TURN_GID=$(docker run --rm --entrypoint id coturn/coturn:4.6.3 -g)
install -d -m 755 "$TARGET"
install -m 644 "$LINEAGE/fullchain.pem" "$TARGET/fullchain.pem"
install -m 640 -o root -g "$TURN_GID" "$LINEAGE/privkey.pem" "$TARGET/privkey.pem"
if systemctl is-active --quiet miku-quota; then
  systemctl restart miku-quota
fi
```

执行：

```sh
sudo chmod 700 /etc/letsencrypt/renewal-hooks/deploy/miku-turn-cert.sh
sudo /etc/letsencrypt/renewal-hooks/deploy/miku-turn-cert.sh
sudo systemctl enable --now certbot.timer
sudo certbot renew --dry-run
```

第一次手工执行脚本会复制证书；后续成功续签时 Certbot 自动执行。重启配额守护会短暂中断中继语音并计入恢复预留量，因此安排在合适的维护时段。脚本在守护尚未启动时不会主动开启中继。

从容器身份检查文件可读性，不启动 TURN：

```sh
cd /opt/study-with-miku
sudo docker compose --env-file deploy/.env -f deploy/compose.yml run --rm --no-deps \
  --entrypoint /bin/sh coturn -ec 'test -r /certs/fullchain.pem && test -r /certs/privkey.pem'
```

返回 0 才继续；失败时检查实际容器 UID/GID、目录权限和证书路径，不要直接把私钥改成全员可读。

## 6. 启动 VPS 服务和流量守护

### 6.1 启动备用网页、信令和状态 HTTPS 入口

```sh
cd /opt/study-with-miku
sudo docker compose --env-file deploy/.env -f deploy/compose.yml config --quiet
sudo docker compose --env-file deploy/.env -f deploy/compose.yml up -d --build signal web
sudo docker compose --env-file deploy/.env -f deploy/compose.yml ps
sudo docker compose --env-file deploy/.env -f deploy/compose.yml logs --tail=80 signal web
```

Caddy 使用 host 网络，会占用主机 80/443。如果 VPS 已有 Nginx、Caddy 或其他面板占用这两个端口，需要把两个站点合并进现有反向代理，或调整部署结构；不能直接再启动一个监听相同端口的 Caddy。

验证：

```sh
curl -fsS https://study-vps.example.com/api/health
```

预期返回 `{"ok":true}`。`https://study-vps.example.com` 应打开自习室页面。此时状态接口可能暂时 502，因为守护尚未启动。

### 6.2 安装并启动配额守护

```sh
sudo cp /opt/study-with-miku/deploy/miku-quota.service /etc/systemd/system/miku-quota.service
sudo systemctl daemon-reload
sudo systemctl enable --now miku-quota
sudo systemctl status miku-quota --no-pager
sudo journalctl -u miku-quota -n 80 --no-pager
sudo nft list table inet miku_quota
```

它会先安装防火墙配额，再通过 Compose 启动 `coturn`。不要手工 `up` coturn，也不要把 coturn 的 `restart: "no"` 改为自动重启。自动重启可能绕过守护的启动顺序。

检查容器和端口：

```sh
cd /opt/study-with-miku
sudo docker compose --env-file deploy/.env -f deploy/compose.yml --profile relay ps
sudo docker compose --env-file deploy/.env -f deploy/compose.yml --profile relay logs --tail=80 coturn
sudo ss -lntup
```

确认 coturn 在运行，3478/5349 有对应监听，8790 只在 `127.0.0.1`。守护状态中的 `enabled=true` 只是“配额允许且启动命令成功”，**不是 TURN 连通性探测**；必须结合容器状态和通话实测判断。

### 6.3 验证状态接口和 TURN TLS

从你的管理电脑用 PowerShell读取状态，避免把真实密钥写进一条固定命令：

```powershell
$statusSecret = Read-Host '输入 RELAY_STATUS_SECRET'
Invoke-RestMethod 'https://relay-status.example.com/status' -Headers @{ Authorization = "Bearer $statusSecret" }
Remove-Variable statusSecret
```

正常响应类似：

```json
{"enabled":true,"at":1796000000000,"used":123456789,"limit":1800000000000,"warning":false}
```

- `at`：当前更新时间，毫秒 Unix 时间戳，示例中的数字不是实际值。
- `used`：守护估算的本周期已用量，bytes。
- `enabled`：配额是否允许提供中继。
- 不带有效密钥访问应返回 403，这属于正常行为。

在具备 OpenSSL 的管理机检查 TURN 证书：

```sh
openssl s_client -connect turn.example.com:5349 -servername turn.example.com -verify_return_error </dev/null
```

应看到正确域名的证书链且验证成功。这只证明 TLS，不证明 TURN 分配或音频中继成功。

## 7. 部署 Cloudflare Worker

以下在**管理电脑的项目根目录**执行，需要 Node.js 22.12+，推荐 Node.js 24。

```sh
npm ci
npx wrangler login
```

### 7.1 修改非敏感配置

编辑 `wrangler-room.toml`，保留原有 Durable Object binding 和 migration，只修改名称/变量。示例：

```toml
name = "miku-private-study"
main = "workers/room.js"
compatibility_date = "2026-11-01"

[vars]
ALLOWED_ORIGINS = "https://study.example.com,https://你的项目名.pages.dev"
STUN_URL = "stun:stun.cloudflare.com:3478"
TURN_URLS = "turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp"
RELAY_STATUS_URL = "https://relay-status.example.com/status"

[[durable_objects.bindings]]
name = "STUDY_ROOM"
class_name = "StudyRoom"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["StudyRoom"]
```

Pages 项目名还未确定时，先使用计划绑定的 `https://study.example.com`，随后补充实际 `pages.dev` origin 并重新部署。不要使用 `*`；任意预览域名不应自动获得房间访问权限。

这里的 `STUN_URL` 控制后端返回的 STUN 地址；客户端初始连接目前也有默认 Cloudflare STUN 地址。若要完整替换 STUN 服务，还需同步检查 `src/room/media.js` 的 `STUN` 常量。

### 7.2 部署并添加 Secrets

```sh
npm run deploy:room
npx wrangler secret put ADMIN_SECRET --config wrangler-room.toml
npx wrangler secret put TURN_SECRET --config wrangler-room.toml
npx wrangler secret put RELAY_STATUS_SECRET --config wrangler-room.toml
```

每条 `secret put` 会提示输入值：

- `ADMIN_SECRET`：Worker 自己的管理员密钥。
- `TURN_SECRET`：与 VPS 完全相同。
- `RELAY_STATUS_SECRET`：与 VPS 完全相同。

第一次部署尚未配置 Secrets 时，管理接口不可用、中继不可用是预期状态。添加完成后再创建邀请。后续修改 TOML 用 `npm run deploy:room`；不要假定只修改本地 `.env` 会更新 Worker。

在 Cloudflare 控制台进入该 Worker 的设置，通过「域和路由 / 自定义域」绑定 `api-study.example.com`。确认健康检查：

```sh
curl https://api-study.example.com/api/health
```

预期 `{"ok":true}`。没有自定义域时使用部署输出的 `workers.dev` URL。

Worker 用 SQLite Durable Object 保存单个房间，当前可使用支持该类型的免费套餐，但免费额度和产品计费以 [Cloudflare 官方说明](https://developers.cloudflare.com/durable-objects/platform/pricing/) 为准。不要删除或随意重命名 `STUDY_ROOM` binding、`StudyRoom` class 和已发布 migration；否则可能影响现有存储或部署。

## 8. 部署 Cloudflare Pages

### 8.1 先检查静态资源尺寸

Pages 单文件大小上限需符合 [Pages 平台限制](https://developers.cloudflare.com/pages/platform/limits/)，当前按 25 MiB 检查。PowerShell：

```powershell
npm run build
Get-ChildItem dist -Recurse -File | Where-Object Length -gt (25 * 1024 * 1024) | Select-Object FullName, Length
```

Linux：

```sh
npm run build
find dist -type f -size +26214400c -print
```

没有输出即通过该尺寸检查。三个动态背景现在直接引用 `https://study.mikumod.com/1.mp4`、`2.mp4`、`3.mp4`，构建产物排除仓库里原有的三个视频文件，Docker 构建上下文也排除它们。源文件仍保留在仓库中。背景流量由浏览器直接请求原站，不经过 Pages 或 VPS，应用不整段离线缓存这些外站视频。如其他资源超限，先压缩或另行托管；不要直接上传超限文件。

### 8.2 通过 Git 集成部署

在 Cloudflare 控制台的 Workers & Pages 中创建 **Pages 项目**，连接包含本次修改的仓库：

| 选项 | 值 |
|---|---|
| 框架预设 | Vue/Vite，或手动设置 |
| 根目录 | 仓库根目录；若处于 monorepo，填实际项目相对路径 |
| 构建命令 | `npm run build` |
| 构建输出目录 | `dist` |
| 环境变量 `NODE_VERSION` | `24` |
| 环境变量 `VITE_ROOM_API` | `https://api-study.example.com` |
| 可选环境变量 `VITE_METING_API` | 你自己的 Meting API URL；配置后可获取网易云/QQ 音乐歌单 |
| 可选环境变量 `VITE_CLARITY_PROJECT_ID` | Microsoft Clarity 项目 ID；配置后在生产构建启用行为分析 |

`VITE_ROOM_API` 是 **origin**，不要填 `wss://`，不要加 `/api` 或 `/api/room/ws`。前端会自动构造 HTTP API 和 WSS 地址。

这里不要填写 `ADMIN_SECRET`、`TURN_SECRET` 或 `RELAY_STATUS_SECRET`。Pages 只需要公开的前端配置。

Microsoft Clarity 已通过 `@microsoft/clarity` 接入。在 [Clarity 项目列表](https://clarity.microsoft.com/projects) 创建或打开项目，从 Settings → Overview 取得 Project ID，将其填入 Pages 生产环境的 `VITE_CLARITY_PROJECT_ID`，然后触发一次新的构建部署。该 ID 是公开的项目标识，不是 API 密钥，不需要配置到 Worker，也不要再在 HTML 中重复插入 Clarity 跟踪代码。

未填写该变量时不加载 Clarity；`npm run dev` 中也不启用。需要本地构建时，在根目录 `.env.local` 中填写 `VITE_CLARITY_PROJECT_ID` 后执行 `npm run build`。使用邀请链接访问时，Clarity 延迟到邀请兑换成功、凭证从地址栏移除后再初始化；邀请凭证区域额外设置了录屏遮罩，包括手动显示凭证的情况。取消统计时删除或清空环境变量并重新部署前端。

部署后先访问 `<项目名>.pages.dev`。再在 Pages「自定义域」添加 `study.example.com`，按照向导完成 DNS 绑定。确认 Worker 的 `ALLOWED_ORIGINS` 包含最终使用的 origin。

如果没有使用 Git 集成，也可本地设置 `VITE_ROOM_API` 后执行 `npm run build`，再运行 `npx wrangler pages deploy dist --project-name <你的Pages项目名>`；必须先创建对应 Pages 项目。直接上传模式中的 `VITE_ROOM_API` 取自本地构建环境，不会在上传时重新替换 JS。

### 8.3 为什么修改地址后仍连接旧服务器

`VITE_ROOM_API` 是构建期变量。修改 Pages 变量后需要触发一次新的部署；修改 VPS `deploy/.env` 对 Pages 无效。部署完成后关闭旧页面再重新打开；当前 PWA 不会为了更新而主动中断正在进行的会议。

在浏览器开发者工具的 Network 中确认 WebSocket 连接到：

```text
wss://api-study.example.com/api/room/ws
```

## 9. 创建和撤销邀请

房间聊天直接沿用原版聊天面板，包含头像、完整日期时间、表情包和引用回复，消息区独立滚动，输入框固定在面板底部。服务端和前端统一按 7 天过期，同时保留最近 100 条的数量上限，超过数量上限的旧消息会提前移出记录。已经按旧规则清理的消息无法恢复。修改消息保留策略需要同时发布 Worker（或更新 VPS Node 信令）和前端。

在自习室「设备与画质」中可以设置自己发送的清晰度（自动、360p、480p、720p、1080p）和帧率（10、15、24、30 FPS），设置会保存到当前浏览器，开会前或通话中都可调整。纯音频模式下禁用视频选项。小画面仍采用低码率，朋友放大时申请高清；手动选项是上限，不强制弱网维持相同画质。切换已有视频使用 `applyConstraints` 和 sender 参数更新，不重启音频，失败时保留原设置。

当前页面沿用原版全屏背景和悬浮番茄钟。打开邀请链接会自动展开「多人自习室」浮窗；也可以点击右下角入口或顶部番茄钟旁的「自习室」。浮窗右上角的收起按钮只隐藏窗口，不结束通话，退出请用「离开」。原设置面板的「房间聊天」和浮窗内聊天使用同一房间。

左上角「切换背景」可以按需开启原站直链动态背景；默认静态背景以减少流量，手机通话期间暂停动态背景。左下角使用原版 APlayer，歌曲需主动播放，开麦时自动暂停。音乐设置保留本地音乐、网易云、QQ 音乐入口，以及我的歌单、原版推荐歌单和默认歌单。通过公开构建变量 `VITE_METING_API` 启用在线歌单；默认不配置时显示不可用提示，不会清除已有歌单收藏，也不自动使用未知的第三方接口。

### 9.1 管理电脑根目录 .env 示例

在管理电脑项目根目录复制 `.env.example` 为 `.env`。管理 Cloudflare 主房间时至少配置：

```dotenv
ROOM_API_URL=https://api-study.example.com
ROOM_SITE_URL=https://study.example.com
ADMIN_SECRET=替换为Worker的管理员密钥

# 只有在这台电脑本地构建 Cloudflare 前端时才需要
VITE_ROOM_API=https://api-study.example.com
```

根目录示例的其余变量解释：

| 变量 | 用途 | 管理线上邀请时是否需要 |
|---|---|---|
| `ROOM_API_URL` | 邀请 CLI 请求的信令 origin，包含 `https://`，不加 `/api` | 必需 |
| `ROOM_SITE_URL` | CLI 输出邀请链接时使用的网页 origin | 应填写，否则默认输出 localhost 链接 |
| `ADMIN_SECRET` | CLI Bearer 密钥；本地 Node 服务也会读取它 | 必需，匹配当前目标后端 |
| `VITE_ROOM_API` | 本地 Vite 构建时使用的信令 origin；留空表示网页同源 | 仅管理邀请不需要 |
| `VITE_METING_API` | 本地 Vite 构建时使用的 Meting 音乐接口 URL，公开且需允许 CORS；留空时不获取在线歌单 | 仅管理邀请不需要 |
| `ALLOWED_ORIGINS` | 本地 Node 允许的网页 origin | 仅本地服务需要 |
| `HOST` | 本地 Node 监听地址，默认 `127.0.0.1` | 仅本地服务需要 |
| `PORT` | 本地 Node 端口，默认 `8787` | 仅本地服务需要 |
| `ROOM_STATE_FILE` | 本地 Node 的房间数据文件，默认 `./data/room.json` | 仅本地服务需要 |
| `STUN_URL` | 本地 Node 返回的 STUN 地址 | 仅本地服务需要，可省略用默认值 |
| `TURN_SECRET` / `TURN_URLS` | 本地 Node 签发中继凭证的配置 | 本地服务需要中继时填写；邀请 CLI 不读取 |
| `RELAY_STATUS_URL` / `RELAY_STATUS_SECRET` | 本地 Node 查询 VPS 配额的配置 | 同上 |

根 `.env` 不会配置 VPS 上的 Compose，也不会自动上传为 Worker Secrets。Node 的环境文件加载还会受当前终端已存在的同名环境变量影响；若修改文件后 CLI 仍访问旧后端，检查终端环境，避免同名旧值覆盖文件。

### 9.2 邀请命令

```sh
# 有效 7 天；允许 1–720 小时
npm run invite -- create 168

# 撤销：替换为创建时输出的 Invite ID，不是链接中的 token
npm run invite -- revoke <Invite-ID>
```

创建结果包含 Invite ID、到期时间和 `https://study.example.com/#invite=...` 链接。妥善保存 ID，后续撤销要用；不要把管理员密钥发给参与者。用户打开邀请后自行填写昵称。

当前一个邀请可给多位朋友使用，不是一次性或单用户邀请。房间仍限制 6 人；最多保留 100 个未过期邀请和 100 个未过期会话。撤销某个邀请会让使用该邀请的会话失效，并关闭在线连接。

邀请有效期和会话有效期不同：会话最长 24 小时，且不会超过邀请的到期时间。过期后使用仍有效的邀请重新进入。邀请兑换成功后 URL 中的凭证会被移除；标签页刷新使用 sessionStorage 中的会话恢复，复制标签页可能替换原连接。

## 10. 逐项验收与排错

### 10.1 从外部网络按顺序检查

| 步骤 | 操作 | 通过条件 |
|---|---|---|
| 页面 | 打开 Pages 主站 | 页面正常，无整套视频/音乐预加载 |
| Worker | 请求 `/api/health` | 返回 `{"ok":true}` |
| 鉴权 | 创建邀请并从网页加入 | 昵称正常显示，地址栏中的 invite 被清除 |
| WebSocket | 查看 Network 的 WS | 101 升级，随后收到 `welcome` |
| 状态接口 | 携带状态密钥请求 `/status` | 返回新鲜 `at` 和允许状态；无密钥则 403 |
| TLS | 检查 `turn.example.com:5349` | 域名、有效期和证书链正确 |
| 直连 | 两个不同网络设备入房开麦/摄像头 | 语音正常，视频可直连时有画面 |
| 纯音频 | 开启省流模式 | 摄像头关闭，不再收发视频，仍可听说 |
| 中继 | 在确实需要 TURN 的网络测试 | 实际音频连接类型为 relay，中继端口有流量 |
| 容量 | 六人加入后第七人尝试加入 | 第七人被拒绝；正常离房后可补位 |

页面“语音中继可用”只表示后端愿意发凭证，不表示当前正在走 TURN。应通过成员连接状态和 Chrome/Edge 的 WebRTC 诊断页面核对 selected candidate pair；其中 `candidateType=relay` 才证明使用了中继。浏览器发出 TURN Allocate 请求也不代表它最终选中了中继线路。

测试 TCP/TLS 回退需要在隔离测试环境阻断客户端 UDP，再检查是否选用了相应 TURN 传输。当前配置 TLS 使用 5349，**不提供 TURN TLS 443**；只允许外出 443 的严格网络仍可能无法语音中继。不要直接把 TURN 改到 443 与 Caddy 冲突；如必须支持，需额外公网 IP/独立主机及相应代理、证书、配置调整。

### 10.2 常见故障

| 症状 | 优先检查 |
|---|---|
| 页面正常，入房报 403 / `ORIGIN_DENIED` | Worker 的 `ALLOWED_ORIGINS` 是否包含当前 Pages origin，是否误加了末尾 `/`；是否打开了未放行的 preview URL |
| 请求发到 Pages `/api` 而不是 Worker | Pages 构建时未设置 `VITE_ROOM_API`，需重新构建 |
| 邀请 CLI `UNAUTHORIZED` | `ROOM_API_URL` 与 `ADMIN_SECRET` 是否属于同一个后端；密钥是否至少 32 字符 |
| `INVALID_INVITE` / `SESSION_EXPIRED` | 是否用错后端的邀请；是否已过期或被撤销；会话本身最长 24 小时 |
| `ROOM_FULL`，但看到有人刚断线 | 非正常断开会保留席位 60 秒；重连复用会话，不要不断创建新会话 |
| 摄像头/麦克风不可选 | 页面是否 HTTPS，系统和浏览器权限是否开启，设备是否被占用；局域网 HTTP IP 不等同于 localhost |
| “中继不可用” | 检查守护、状态 HTTPS、两端状态密钥、状态是否超 120 秒；Worker 状态查询超时为 3 秒 |
| 中继可用但 TURN 鉴权失败 | Worker 与 VPS `TURN_SECRET` 是否一致，服务器时钟是否正确，旧客户端凭证是否尚未刷新 |
| TURN TLS 失败 | 是否误用了 Origin CA；证书是否与 TURN 域名匹配；容器能否读取私钥；5349 是否开放 |
| TURN 分配成功但没声音 | UDP 分配端口 49160–49260 是否同时在安全组和主机放行，`TURN_PUBLIC_IP` 是否正确 |
| 有语音但没有视频 | 视频直连失败时属于预期降级；视频不会使用 TURN，需要换网络或仅音频 |
| 放大后仍非 1080p30 | 浏览器自适应、设备能力、网络带宽、发送端已有其他高清订阅者或 Safari 兼容降级；看实际统计 |
| Caddy 启动失败 / 证书一直签发失败 | 80/443 是否已被占用，DNS 是否指向本机，证书验证端口是否开放 |
| systemd `Invalid interface` / `nft` 错误 | 网卡名是否存在且没有空格；nftables 是否支持 quota；其他防火墙是否删除了本项目表 |
| 锁屏后断线 | 手机浏览器可能暂停网页；回前台后恢复，必要时点击恢复声音；不承诺后台持续通话 |

### 10.3 日志与诊断命令

```sh
cd /opt/study-with-miku
sudo journalctl -u miku-quota -n 100 --no-pager
sudo docker compose --env-file deploy/.env -f deploy/compose.yml logs --tail=100 signal web
sudo docker compose --env-file deploy/.env -f deploy/compose.yml --profile relay logs --tail=100 coturn
sudo nft -j list quota inet miku_quota budget
```

Worker 日志在管理电脑查看：

```sh
npx wrangler tail --config wrangler-room.toml
```

日志分享前移除邀请、会话凭证和密钥。Linux/nftables 真正的配额断流行为、NAT 穿透和手机浏览器需要实机验收；Windows 本地单元测试不能代替这些步骤。

## 11. 流量配额设置与维护

### 11.1 计量口径

默认按指定公网网卡 **入站 + 出站** 合计，包括同机其他业务，并按指定时区每月某日重置。单位是十进制 bytes：

| 用量 | 配置值 |
|---|---:|
| 120GB 已使用 | `120000000000` |
| 1.5TB 告警 | `1500000000000` |
| 1.8TB 停止中继 | `1800000000000` |
| 2TB 套餐名义额度 | `2000000000000` |

若供应商显示的是 GiB/TiB、仅出站流量或不同账期，先统一口径。本实现没有“仅出站”开关；仍按双向合计保守计量。30 天滚动周期或每月 29–31 日结算目前不能只靠环境变量表达，不应填一个不匹配的日期并假定准确。

达到阈值时，内核 quota 规则阻断 TURN 监听和分配端口；守护随后停止 coturn、报告不允许中继。Worker 查询失败、状态过旧或不允许时不再发 TURN 配置。已有凭证不会撤销已经发生的流量，已有中继真正断开依赖 VPS 防火墙规则。

**1.8TB 是停止中继的阈值，不是整机所有业务的总流量硬上限。** 网页、SSH、备份或其他服务仍能消耗剩余流量，需要另行监控。主机公网计量也无法保证和供应商账单逐字节一致。

### 11.2 崩溃恢复余量

守护每 5 秒保存一次。状态文件提前多记一份 `QUOTA_RECOVERY_RESERVE_BYTES`，用于重启后保守覆盖未写盘部分。默认 64MB 只适用于合适的峰值带宽，不应原样套用所有套餐。

计算参考：

```text
至少预留 bytes ≈（最大入站 Mbps + 最大出站 Mbps）× 1,000,000 ÷ 8 × 5
```

| 网卡可能达到的峰值 | 5 秒双向量 | 建议起始 reserve |
|---|---:|---:|
| 入站/出站各 50Mbps | 62.5MB | 128MB，即 `128000000` |
| 入站/出站各 100Mbps | 125MB | 256MB，即 `256000000` |
| 入站/出站各 1Gbps | 1.25GB | 2GB，即 `2000000000` |

应留出额外余量应对调度延迟；长时间卡死无法由固定 5 秒估算完全覆盖。频繁重启会重复保守加量，不会自动退回。守护停止期间的其他业务流量、部署前用量和供应商延迟结算需要人工核对，不能仅凭本地计数认为账单绝不会超额。

### 11.3 校准当前账期已用量

首次初始化前填写 `QUOTA_INITIAL_BYTES`。状态文件已存在时，修改它不会生效。要校准：

1. 停止守护：`sudo systemctl stop miku-quota`，中继会停止，保留阻断规则。
2. 备份 `/var/lib/miku-quota/state.json`，读取供应商最新数据并换算成相同口径。
3. 用 `sudoedit /var/lib/miku-quota/state.json` 调整 `used`；默认以现有计数和供应商换算值中的较大值保守校准，保留对应账期的 `cycle`。例如每月 5 日重置，12 月 3 日仍属于 `YYYY-11-05` 周期。
4. `sudo systemctl start miku-quota`，重新检查日志与状态接口。

不要通过删除状态文件或修改系统日期来恢复额度。更改重置日/时区前也必须先对账，因为代码检测到周期字符串变化会开始新周期。

告警只写 journald，可通过 `journalctl -u miku-quota -f` 查看 `quota_warning`；如需邮件/短信，用自己的监控系统订阅，不会自动向他人发送消息。

## 12. 更新备份与切换 VPS

### 12.1 配置修改的生效方式

| 修改内容 | 操作 |
|---|---|
| Pages 的 `VITE_ROOM_API` / 前端代码 | 重新构建并部署 Pages |
| Worker `[vars]` / 后端代码 | `npm run deploy:room` |
| Worker 敏感配置 | `npx wrangler secret put <名称> --config wrangler-room.toml` |
| VPS `.env` 中的 Caddy 域名、Node 配置 | `docker compose ... up -d --force-recreate signal web`；仅 `restart` 不会重读容器环境 |
| VPS 配额变量 | 重启 `miku-quota`，修改账期前先对账 |
| VPS `TURN_SECRET` 等 coturn 环境 | 停止守护、移除已停止的 coturn 容器、再启动守护，确保新容器读取环境 |
| TURN 证书 | 执行证书 hook，经守护重启 coturn |

VPS 更新代码/镜像的维护流程：

```sh
cd /opt/study-with-miku
sudo systemctl stop miku-quota
# 此处更新成已验证的源码版本，保留 deploy/.env、certs 和持久数据
sudo docker compose --env-file deploy/.env -f deploy/compose.yml build signal web
sudo docker compose --env-file deploy/.env -f deploy/compose.yml --profile relay pull coturn
sudo docker compose --env-file deploy/.env -f deploy/compose.yml --profile relay rm -f coturn
sudo docker compose --env-file deploy/.env -f deploy/compose.yml up -d signal web
sudo systemctl start miku-quota
```

上面的 `rm` 仅移除已停止的 coturn 容器，证书来自主机 bind mount；没有删除数据卷。不要使用 `docker compose down -v` 清理更新，它会删除 Node 房间和 Caddy 数据卷。

TURN 共享密钥轮换需要 Worker 与 VPS 同步，旧凭证可能在刷新前失败。前端正常每 40 分钟刷新一次最长 1 小时的 TURN 凭证，密钥轮换应安排维护窗口，并让参与者重新入房。

### 12.2 备份什么

- `deploy/.env`、管理电脑 `.env`：加密备份，限制访问。
- `/var/lib/miku-quota/state.json`：配额持久状态，不能丢失。
- Compose 的 `room-state` volume：备用 Node 的邀请摘要、会话摘要和临时聊天；卷实际名称带 Compose 项目前缀，可用 `docker volume ls` 查找。
- Caddy 的 `caddy-data`、`caddy-config` volume，以及 Certbot 的 `/etc/letsencrypt` 和 DNS 凭证：按密钥材料保护。
- Worker 的房间状态在 Cloudflare Durable Object，**不在 VPS 数据卷中**；VPS 备份不会同步备份或迁移它。当前没有提供两个后端之间的房间数据迁移命令。
- 番茄钟统计、待办、日历存储在各用户浏览器 localStorage，服务器备份不会包含它们。

### 12.3 从 Cloudflare 切到备用 VPS

最快的备用方式是让朋友访问 `https://study-vps.example.com`，在管理电脑把 `ROOM_API_URL`、`ROOM_SITE_URL` 和 `ADMIN_SECRET` 切到 VPS 对应值，重新生成邀请。

两个后端的邀请、会话和临时聊天独立；Cloudflare 邀请不能直接用于 VPS。换域名还会改变 localStorage origin，旧主站学习记录不会出现在备用域名中，但没有被删除。

若要保留同一浏览器 origin，可在维护窗口将 `study.example.com` 从 Pages 自定义域解绑，调整 DNS 指向 VPS，把 VPS `SITE_DOMAIN` 改成该主域名，并将 Node `ALLOWED_ORIGINS` 加上它，然后重新创建 web/signal 容器。需等待 DNS 和证书生效。已有 PWA 缓存仍可能带着 Worker 地址，要关闭旧页面、更新页面版本；必要时只注销旧 Service Worker 并刷新，**不要清除整个站点存储以免删除学习记录**。

## 13. 本地开发与测试

本地开发时使用根 `.env.example` 的 localhost 默认值，`VITE_ROOM_API` 留空，Vite 会代理 `/api` 到 `127.0.0.1:8787`。不要误用管理线上邀请的 `.env`，否则本地网页可能连到线上房间。

```sh
npm ci
npm run dev:server
# 另一个终端
npm run dev
# 再一个终端，先保证根 .env 中 ADMIN_SECRET 已填写
npm run invite -- create 168
```

测试命令：

```sh
npm test
npm run build
python deploy/test_quota.py
npm run test:e2e
npx wrangler deploy --dry-run --config wrangler-room.toml
```

Windows 浏览器测试默认使用已安装的 Edge；其他系统默认 Chromium，先执行 `npx playwright install chromium`。`PLAYWRIGHT_CHANNEL` 可以指定其他已安装浏览器。测试使用假摄像头/麦克风和 `--disable-gpu`，不能替代实际手机、NAT 和 TURN 网络验证。

上线前还需要完成：大陆各运营商访问、TURN UDP/TCP/TLS 回退、Linux 配额触发断流与重启恢复、Android/iOS 权限和锁屏恢复，以及六人连续 9 小时稳定性与流量记录。当前端显示或配置了 1080p30，也要以实际 WebRTC 统计为准。
