# 余温 Afterglow · V2 · 可选私密云备份

> 把某一天，留成一束光。

在 V1 高保真原型的基础上，V2 把它做成了一个**真的可以创建密文库、批量上传多张照片、选择排版、在本机加密收好并重新解锁阅读**的版本。现在还可以把密文快照备份到 GitHub 私密仓——直接在浏览器里上传，不需要 Cloudflare。

![V2 多图工作台](screenshots/03-studio-multi-upload.png)

## 这一版新增了什么

- **真实的本地加密**：第一次打开先创建主口令（至少 8 个字符），生成一次性恢复密钥；之后每次打开页面都要解锁。主口令、资料库密钥、每条图文和每张照片的关系见下文。
- **多图工作台**：一次可多选最多 24 张照片，支持拖入、本机压缩去 EXIF、继续追加、拖拽排序、用 ‹ › 微调顺序、设为封面、逐张写图片说明。
- **四种多图排版 + 自动编排**：`窗景`、`错落`、`印样`、`长卷`；边改文字、排序和排法，边在右侧实时预览，再点「加密保存并显影」。
- **多图显影页**：1 张、2 张、3–24 张都有对应版式；手机端自动重排。照片可点开灯箱、左右切换或键盘方向键浏览。
- **全文搜索**：按 `/` 或点顶栏搜索，在标题、正文、引语、小记事、标签里查找，命中词高亮。
- **空文库引导**：创建后直接进入工作台；取消后会看到带上传入口的空时间镜头与空年表。
- **恢复密钥 + 真正的密钥轮换**：忘记主口令时，用 20 位恢复密钥解封。设置新主口令会**生成新的资料库密钥（VK）**、重新加密全部记忆与图片密文，并显示一把新的恢复密钥。旧的 VK、旧主口令和旧恢复密钥不再能解开新数据；已上传的旧密文快照不会因此从 GitHub 历史中消失。
- **可选私密云备份（浏览器直连）**：在顶栏「云备份」里粘贴一个只授权 `afterglow-vault` 的 GitHub Fine-grained token。连接后，每次保存／删除记忆都会把整份**已加密**的密文库快照写入该私密仓的 `vault.json`；新设备可从门厅「从 GitHub 私密仓恢复」。
- 保留 V1 的夜航 / 晨雾主题、时间镜头、手机时间罗盘、今日回声、年表与旧演示（`?demo=1`）。

## 立即打开

只需要 Node.js 18+，无第三方运行依赖：

```bash
npm run dev
# 打开 http://127.0.0.1:4173
```

**第一次进入（本机密文库）**

1. 设置主口令（至少 8 个字符）并确认。
2. 复制或下载只显示一次的恢复密钥，勾选「我已经把它记下」，点「收好了，进入我的时光」。
3. 进入多图工作台：拖入多张照片 → 写日期 / 标题 / 小记 → 选排法 → 看右侧实时预览 → 「加密保存并显影」。
4. 之后回到 `http://127.0.0.1:4173/`，输入主口令解锁。刷新后会自动上锁。

**只想看看**：打开 [http://127.0.0.1:4173/?demo=1&theme=night](http://127.0.0.1:4173/?demo=1&theme=night)。这是 12 条明文的公开演示样例；工作台入口会提示「只读」。

`?theme=night` 是夜航，`?theme=dawn` 是晨雾；不传时按本地时间（07:00–19:00 晨雾）切换。直达页面仍可用 `#/index`、`#/day/<id>`、`#/studio`。


## 打开私密云备份（GitHub 私密仓）

- 线上版：<https://yun-ai-base.github.io/afterglow/>
- 私密仓：<https://github.com/yun-ai-base/afterglow-vault>（Private）

1. 在 GitHub 的 **Settings → Developer settings → Personal access tokens → Fine-grained tokens** 新建 token。
2. **Repository access** 只选 `afterglow-vault`；**Permissions → Contents: Read and write**（Metadata 保持只读；其余不需要）；有效期建议 30–90 天。
3. 在余温里解锁后点顶栏的「云备份」，粘贴 token，点「验证并连接私密仓」。token 只保存在当前浏览器的 IndexedDB，不写进任何仓库。
4. 第一次连接且私密仓还没有快照时，会自动上传当前密文库；之后每次「加密保存并显影」或删除记忆，也会自动覆盖私密仓里的 `vault.json`。
5. 新设备：在门厅点「从 GitHub 私密仓恢复」→ 粘贴同一 token → 验证并连接。这台设备还没有本机密文库时，连接成功会**自动从私密仓恢复**并刷新为「回到你的时间」→ 输入原主口令解锁（不需要在手机上先创建一个新库）。若本机已有密文库，则要点「从私密仓恢复」并确认覆盖。

![云备份设置](screenshots/17-cloud-modal.png)
![云备份已连接](screenshots/18-cloud-connected.png)

- GitHub 云备份是 `afterglow-vault-index` v2：`vault.json` 存 config 与 ID 清单，`records/e_*.json` 与 `records/b_*.json` 保存每条密文记录；`.afterglow` 导出文件是 `afterglow-vault-snapshot` v1（同样的密文、用于本机交接）。两种格式都不含明文标题、正文或图片。
- 上传/恢复仍是整份快照覆盖，不做自动合并；两台设备不要同时编辑，后写入会覆盖先写入。每次上传用 Git Data API 生成一个**无父提交的根快照**，再强制把 `main` 指向它：正常仓库页只保留最新一份快照，不再按保存次数累积可见历史。GitHub 后端可能仍短暂保留不可达提交对象；要彻底清除须重建仓库或请 GitHub 清理。
- 通过「忘记主口令 → 恢复密钥 → 新主口令」时，会重新生成 VK、重加密全部 entries / blobs，并显示新的恢复密钥；旧恢复密钥随即失效。链接、token 与账号设置仍在。
- token 是仓库范围的凭据，存在浏览器里：共享设备或浏览器被入侵时可能被读取。这里用「只授权一个私密仓的 Contents 读写 + 短有效期」把影响限制到最小，但安全性不如由 Worker 持有 token 的方案。
- 不使用（或要换 token）时点「断开连接」：只删本地 token，不会删私密仓快照。要彻底撤销，请到 GitHub token 设置里删除该 token，或删除私密仓。
- 当前单次快照上限约 72 MB（受 GitHub Contents API 限制），超出时会提示而不上传。

## 多图排版的四种方式

| 排法 | 适合 | 排版行为 |
| --- | --- | --- |
| **窗景 WINDOW** | 一张主图 + 一组随行照 | 1 张：拱窗大图；2 张：拱窗主图 + 右下相纸叠片；3 张以上：大主图 + 右侧两张小图，其余在下方三列铺开。 |
| **错落 MOSAIC** | 5–9 张情绪、节奏不同的照片 | 手机与桌面都用两列流动；宽窄、高低、圆角方向交替，像一页手工贴好的手账。 |
| **印样 CONTACT** | 很多张同一天的记录 | 等大方格（3 列，手机上同样 3 列），像一张胶片印样；悬停时浮出照片说明。 |
| **长卷 SCROLL** | 想一张张慢慢看的风景 | 横向 `scroll-snap` 长卷；桌面上可用左右箭头滚动，手机上直接左右滑。 |

「自动编排」会按照片数量选择：1–2 张 → 窗景；3–6 张 → 错落；7 张以上 → 印样。长卷需要自己选。工作台里会实时显示当前实际使用的排法。全部布局最终都保存在这条记忆的密文数据里，重开页面依然保持。

**上传时的细节**：选中的照片会先在本机用 Canvas 转成 WebP（展示图最长边 1800px；缩略图 600px），同时去掉 EXIF 元数据并提取三个主色。原图不会留存或上传；最多 24 张 / 单张 60MB；SVG 和浏览器无法解码的格式会给出失败提示而不会破坏其他照片。

## 一组画面

| 窗景 · 6 张 | 错落 · 5 张 |
| --- | --- |
| ![窗景](screenshots/05-detail-window.png) | ![错落](screenshots/06-detail-mosaic.png) |
| **印样 · 9 张** | **长卷 · 4 张** |
| ![印样](screenshots/07-detail-contact.png) | ![长卷](screenshots/08-detail-film.png) |

| 手机 · 时间罗盘 | 手机 · 多图工作台 | 手机 · 多图显影 |
| --- | --- | --- |
| ![手机时间镜头](screenshots/13-mobile-lens.png) | ![手机工作台](screenshots/14-mobile-studio.png) | ![手机显影](screenshots/15-mobile-detail.png) |

更多：[建库门厅](screenshots/01-gate-create.png) · [恢复密钥](screenshots/02-recovery-key.png) · [时间镜头](screenshots/04-time-lens.png) · [灯箱](screenshots/09-lightbox.png) · [搜索](screenshots/10-search.png) · [年表](screenshots/11-index.png) · [晨雾镜头](screenshots/16-time-lens-dawn.png) · [手机建库门厅](screenshots/12-mobile-gate.png)。全部截图都在 [`screenshots/`](screenshots/)。

## 密文库如何工作

- **资料库密钥（VK）**：创建时随机生成 256-bit，用于本机所有 AES-256-GCM 加解密；它不会以明文形式写入存储。
- **主口令**：用 PBKDF2-HMAC-SHA-256（600,000 次、16 字节随机盐）派生 KEK，再用 AES-GCM 封装 VK。解锁时在浏览器内派生 KEK 并解包 VK；主口令不会离开设备。
- **恢复密钥**：20 位（约 100-bit）随机密钥，使用另一组盐独立封装同一个 VK。保存的只有被它封装的 VK；恢复密钥本身只显示一次。恢复流程最后会要求设置新主口令。
- **每条记忆**：标题、日期、章节、正文、引语、小记事、标签、布局和照片元数据只在加密后写入 IndexedDB；每条记录独立随机 IV。
- **每张照片**：展示图和缩略图分成两个密文 blob，各自随机 IV、AES-256-GCM 加密，blob ID 是随机字节。明文的展示图/缩略图只在内存里通过 `Blob` URL 存在，锁定或关闭页面即释放。
- **上锁**：`lock` 会清空 VK、清除解密后的 DOM 内容并撤销所有图片 URL；刷新页面不会自动解锁。
- **离线与存储**：密文库就在此浏览器的 IndexedDB 中；解锁后无需网络。默认只在本地；连接 GitHub 私密仓后，密文快照会额外备份到私有仓。**未连接时清除站点数据仍会丢失密文库**；连接后可从云端快照恢复（恢复需要同一主口令）。

实现位置：[`assets/js/vault.js`](assets/js/vault.js)（密码学与 IndexedDB）、[`assets/js/studio.js`](assets/js/studio.js)（多图工作台）、[`assets/js/gallery.js`](assets/js/gallery.js)（多图排版）、[`assets/js/app.js`](assets/js/app.js)（门厅、显影、搜索、灯箱与路由）。

## 当前的边界（请先看）

这一版是 **浏览器直连私密仓版**：私密数据仓已接入，但没有 Cloudflare Worker 门房。

- `afterglow-vault` 是 Private 数据仓，里面只存加密后的 `vault.json`。没有 Worker、设备令牌或一次性配对；云备份靠你手工创建的 Fine-grained token（只授权这个私密仓的 Contents 读写）。
- token 存在浏览器 IndexedDB，而不是服务端 Secret；共用电脑或浏览器被入侵时可能被读取。安全性弱于 Worker 持有 token 的方案。建议短有效期、只授权一个仓，不用时在 GitHub 撤销。
- 云同步是整份快照覆盖，不自动合并多设备编辑；两台设备同时改，后写入覆盖前面的（上传以最新 ref 为基底强制更新 main，没有并发锁）。没有设备管理或撤销列表。
- 仍使用浏览器原生的 PBKDF2-HMAC-SHA-256（60 万次），不是 Argon2id。
- 还没有对已保存的记忆做编辑或重新排序；没有导出/导入密文库，也没有任意时刻主动轮换口令的设置入口（目前通过「恢复密钥 → 新主口令」触发完整 VK 轮换）；照片会压缩成展示图，不保留原图。
- 公开演示（`?demo=1`）是明文样例；演示模式不能写密文库，也不显示云备份入口。
- 云备份由浏览器直接调 api.github.com：用 Contents / Git Data API 读写 `vault.json`，每次上传改写为单提交根快照。CORS 已允许。旧的无父提交之前的快照可能仍由 GitHub 以不可达对象形式保留，无法从客户端保证物理删除。

若以后要更强的 token 防护，再换成 Worker 门房：浏览器只带设备令牌，GitHub 读写 token 留在服务端。当前不依赖 Cloudflare 登录。

## 目录

```text
index.html                    门厅 + 时间镜头 + 年表 + 单日显影 + 多图工作台 + 浮层
server.mjs                    零依赖本地静态服务器（默认 127.0.0.1:4173）
manifest.webmanifest          PWA 清单 / share_target
sw.js                         Service Worker：离线壳 + 分享相册收件箱
package.json                  npm run dev / start
assets/
  css/app.css                 V1 视觉系统与双主题
  css/v2.css                  V2 工作台、排版、搜索、灯箱、恢复密钥、云备份与响应式
  css/fonts.css               自托管字体子集声明（带 unicode-range）
  js/data.js                  12 条公开演示记忆（仅 ?demo=1 使用）
  js/vault.js                 Web Crypto + IndexedDB 本机密文库与密文快照
  js/gallery.js               多图排版引擎（四种排法）
  js/studio.js                多图上传、压缩、排序、封面与实时预览
  js/app.js                   门厅、时间镜头、显影、搜索、灯箱、路由与云备份
  fonts/                      10 个 woff2 字体子集 + 3 份 OFL 授权文本
  icons/                      PWA 图标（192/512 PNG + SVG）
  img/                        23 张演示照片、12 张主图缩略图、grain.png、CREDITS.md
screenshots/                  18 张最终截图（V2 + 云备份）
```

**素材与许可**：演示照片来自 Unsplash，逐张来源见 [`assets/img/CREDITS.md`](assets/img/CREDITS.md)；请在正式使用前换成自己的照片。字体为 Noto Serif SC / Noto Sans SC / Instrument Serif，均按 SIL Open Font License 1.1 授权（文本在 `assets/fonts/OFL-*.txt`）；原型内嵌的是覆盖当前文案的字形子集。

## V3 新功能（本轮）

- **编辑已保存的这一天**：详情页「编辑这一天」可回填工作台，修改文字、增删照片、换封面、改排法；保存时复用未变照片的旧密文块，仅加密新照片并清理被移除的块。
- **加密文件交接**：云备份弹层「只在本机交接」可导出/导入 `.afterglow` 密文文件（无需 GitHub，导入需原主口令）。
- **回收站**：删除改为移入回收站，30 天内可从年表的「回收站」恢复或彻底删除；到期在加载时自动清除。
- **单张删除**：在编辑工作台移除某张照片后，保存会同时删除其展示图与缩略图的密文块。
- **那年今日 / 随机重游**：今日回声升级为同月同日的多年份列表；另提供“随机重游一天”。
- **年度小书 / 回忆放映 / 打印**：年表进入年度小书，按年翻页；可自动放映所选年份的照片，支持浏览器打印/存 PDF。
- **时间胶囊**：工作台可填“封存到未来”，到期前该记忆不出现在时间镜头、年表、搜索，也不会被回声选中；年表的「时间胶囊」列表显示倒计时。
- **语音小记**：工作台可录音（MediaRecorder，需麦克风权限）或选择音频文件；语音作为密文 blob 随该日保存，详情页可播放。
- **PWA**：manifest、192/512 图标、Service Worker 离线壳；支持手机系统分享图片到「余温」的 share_target 收件箱（会等解锁后自动进入工作台）。

**云同步现已按记录增量**：`vault.json` 变成 `afterglow-vault-index`（version 2）清单；每条 entry 和每个 blob 各自是 `records/e_<id>.json` / `records/b_<id>.json` 的密文记录文件。上传时用 Git blob SHA 对比远端树，只传新增或变化的记录，并删除不再引用的记录。`.afterglow` 导出文件仍是 v1 整份快照（用于本机交接）。快照覆盖/无自动合并的限制仍在。

## 已验收

用无头 Chromium 对 V2 做了回归：建库（含口令确认、恢复密钥确认前不落盘）、错误/正确口令解锁、刷新后再解锁、恢复密钥→新主口令→旧口令失效、多选 6 张上传与压缩、拖动排序/左右移动/设为封面、四种排版预览与保存、显影页 6/5/9/4 张排版、灯箱与键盘切换、`/` 搜索、空状态、锁定清场、公开演示回归、390px 手机端与 360px 小屏的横向溢出检查。

云备份另用 Playwright + GitHub API mock 验收：401 错误提示、连接成功自动加密上传、刷新后连接保留、新设备连接后自动恢复并解锁、快照不含明文标题、手机端弹层与顶栏，以及 Git Data 单提交上传（`parents: []`）、连接后自动恢复。另对真实 Chromium 验证了完整 VK 轮换流程：新恢复密钥、entries/blobs 密文改变、旧主口令失效、新主口令可解锁。GitHub API 的 CORS 预检已实际通过；真实 token 的写入会在你下一次保存/连接时走同一条已测试的流程。最终 18 张截图见 [`screenshots/`](screenshots/)。


V3 新增回归（Playwright，本地）：编辑回填/删单张/追加后旧 blob 被替换；.afterglow 导出—新上下文导入并解锁；回收站移入/恢复；语音选择后详情可播放；时间胶囊保存后从时间镜头隐藏、年表胶囊计数正确；那年今日/随机重游；年度小书开合与放映；manifest 与 Service Worker ready。
