# UV 视觉打印助手（U盘版）

适用于 Windows 的 UV 制版和 PrintExp 原生接口助手。支持本机进度摘要、Photoshop COM 只读查询、文件预检和经授权的单次 PRN 投递。仅限匹配的程序构建。扫描、套图、验证及队列控制缺少原生协议，不回退到桌面操作。见[原生端口流程](plugins/industrial-uv-print-troubleshooter/skills/industrial-uv-print-troubleshooter/references/port-only.md)。

版本：0.1.4。本仓库是从 U 盘维护源整理出的公开发布副本；原 U 盘源和设备配置保持原状。

## 收费与设备授权

**人民币 999 元/台，一次性设备授权。** 每台使用设备需单独获得匹配的有效许可证，沿用现有签名与设备校验机制。

该 999 元设备授权的在线收款渠道正在接入，目前尚未开通在线购买入口。仓库不提供自动扣费或自动发放设备许可证。购买与授权事宜请[联系维护者](https://github.com/pursuer1130-max)另行确认。完整说明见 [收费说明](PRICING.md)。

## 安装

需要支持插件市场的 Codex 客户端。添加本仓库市场并安装：

```powershell
codex plugin marketplace add pursuer1130-max/uv-skill
codex plugin add industrial-uv-print-troubleshooter@uv-print --json
```

也可以先克隆或下载完整仓库，执行 codex plugin marketplace add <仓库根绝对路径>，再执行上述安装命令。保留 .agents/plugins/marketplace.json 和完整 plugins/ 目录。安装结构依据 [OpenAI 官方插件打包文档](https://developers.openai.com/plugins/build/plugins)。

在聊天中选择插件，或明确使用 $industrial-uv-print-troubleshooter 并说明当前任务。

## 运行前检查

进入 plugins/industrial-uv-print-troubleshooter/skills/industrial-uv-print-troubleshooter，执行：

```powershell
.\scripts\uv_site_readonly.ps1 -Action LoadCheck
node scripts/uv_hybrid.cjs license
```

公开包不带任何客户或本机许可证，第二条命令在未配置许可时应返回 LICENSE_MISSING。请由许可签发方另行提供匹配的签名许可证，放入该 Skill 的 license/ 目录；签名私钥不得放入仓库。原有专有许可声明保留，公开可见不等于开源授权。

## 能力与运行环境

- 核心文件处理：Node.js 18+，使用内置模块；无需新增 npm 依赖。
- Windows 现场工作：实际安装的软件、当前真实窗口和对应设备；桌面兼容器依赖 x64 Windows 与 .NET Framework 4.x。
- Photoshop、PrintExp、RIIN、相机软件和厂商驱动由使用者自行提供，按当前安装版本重新核实。
- 可选 Python 制图/许可工具分别需要 Pillow 或 cryptography。默认完整性检查不依赖 Python。

默认只读。扫描、框选、验证和打印分别遵守当前任务授权；命令仅消费一次，不因未知结果自动重发。现场图像、模板或材料变化后重新验证，保留打印机原生联锁。软件日志不能证明物理完成或最终质量。

## 目录

- .agents/plugins/marketplace.json：可安装的仓库市场入口。
- plugins/industrial-uv-print-troubleshooter/.codex-plugin/plugin.json：插件元数据。
- plugins/industrial-uv-print-troubleshooter/skills/industrial-uv-print-troubleshooter/：技能入口、通用参考、脚本、适配器和隔离测试。
- plugins/industrial-uv-print-troubleshooter/maintenance/site-20260916/integrity.json：公开副本的文件校验索引；沿用原工具约定的索引路径，内容为本次发布文件。

## 发布范围

本机许可、私钥、客户图稿、订单、截图、原始日志、机器配置、历史授权及现场知识记录已排除。厂商 RIIN/ICC/曲线/DPF 素材不随包分发；具体范围见 [发布说明](plugins/industrial-uv-print-troubleshooter/skills/industrial-uv-print-troubleshooter/references/public-package.md)。

本仓库发布不代表进入 OpenAI 官方插件目录，也不代表其他机器已通过现场验证。

## 验证

从 Skill 目录运行 node --test tests/*.test.cjs 可执行本发布包所附隔离测试。它们检查文件预检、许可拒绝、命令时效与一次性消费、日志脱敏和既有运行守卫；不执行真实扫描或打印。

维护者：[pursuer1130-max](https://github.com/pursuer1130-max)。源码声明：Proprietary，见 [LICENSE](LICENSE)。

仓库创建时的项目介绍保存在 [原始项目说明](docs/PROJECT-OVERVIEW.md)。

## 相机 SDK 查询

从 Skill 目录运行 `node scripts/uv_port.cjs camera`，使用本机 I-TEK IKapC x64 SDK 枚举相机数量。不会打开设备或触发采集。SDK 不随包分发。此命令不能启动 PrintExp 扫描。

## UV-AI 作业中心

在 Skill 目录运行 `node scripts/uv_port.cjs studio` 一次返回软件、接收端、日志和本地作业摘要。只用原生接口，无桌面回退。以下子命令接在 `node scripts/uv_port.cjs` 后。

| 子命令 | 用途 |
|---|---|
| `camera` | 通过 IKapC SDK 枚举相机，不采集 |
| `ps-copy` | 已获导出许可时从正在运行的 Photoshop 唯一打开文档保存 TIFF 副本。仅在确认本地作业目录未受监听时使用。失败先查 queue，不重复导出 |
| `prepare "绝对路径.tif"` | 复制本机已有 TIFF 并预检，不改原图 |
| `queue`、`job ID` | 查看最近 12 个任务或指定任务。作业 ID 为 32 位小写十六进制 |
| `hold ID`、`release ID`、`withdraw ID` | 暂停、恢复或撤回本地准备流程。撤回保留文件。只影响本地作业记录，不控制 RIIN、PrintExp、独立投递计划或机台 |
| `collect-prn ID "完整路径\ID.prn"` | 检查 RIIN 文件模式的同名输出。复核原图、输出时间和两次哈希，进入 rip_review，不能据此认定通道和套位正确 |

作业副本在 `%USERPROFILE%\AppData\Local\UVSkill\studio\ID\ID.tif`。该目录须在所有监听目录之外。图稿预检不能代替印前验收。RIIN 需具备当前机型和曲线、启用的文件输出方案及独立 PRN 目录。未核实方案时不要写入热文件夹。仅接收已生成的同名 PRN，不自动向机器发送。在 rip_review 阶段核对通道、方向、尺寸、套位和对应关系。投递另按原生端口流程确认，禁止对已暂停或撤回的作业创建或执行投递计划。

没有可用原生协议时不做窗口控制。扫描、建模、套图、画布打印和设备队列控制仍需适用的 PrintExp 软件接口。

## 已有扫描图自动套图（离线预览）
运行 `node scripts/uv_port.cjs vision line "底版绝对路径" "线稿绝对路径"` 对齐浅底深线稿。运行 `node scripts/uv_port.cjs vision multi "扫描图绝对路径" "透明图案绝对路径" 0.38 0.385` 分别按物件宽度比例及自上而下的中心高度比例贴图。multi 适用于近竖直、长边清晰且高度接近整幅的分离工件，可能漏检或把空隙误判成物件。需 Codex Python 3.11+、Pillow 和 NumPy。
只汇报件数及返回目录。检查 preview.png、placement.json、透明 artwork.png 与 estimated-area.png。white-mask.png 仅为透明度，lightness-mask.png 为亮度乘透明度。没有毫米标定、专色映射或设备验证，禁止直接投产。不操作桌面，不触发扫描、RIP 或打印。


## 原尺寸核对与 Photoshop 分层校样
一比一任务先找同款原图，核对方向、细节和左右件。禁止随意替换图案。不要使用 line 或 multi 做精确套位，它们仅作示意。
同画布深色线稿可用 `node scripts/uv_port.cjs vision rigid "底版PNG" "线稿PNG"`，只平移，不缩放，输出蓝色 registration.png 和分区位移、越界统计。局部不一致或越界必须报告。
用 `node scripts/uv_port.cjs ps-proof "基准稿" "核对图"` 从运行中且没有打开文档的 Photoshop 通过 COM 创建分层校样。输入本机绝对路径 PNG/TIFF。基准稿画布不缩放，核对图须单层，等比例画布按基准像素重采样并以 50% 透明度叠加。仅用同一取景范围的图。保存新 PSD 和预览，关闭临时文档。失败先检查文档与输出。校样不是 RIP 作业，图层重叠不能证明实物精度。


## 整台图定位与独立相机采集
运行 `node scripts/uv_port.cjs vision locate "整台灰度PNG" "同倍率工件扫描裁图" "对应完整画布彩稿"`。三项均为本机绝对路径。先从当前 PrintExp 配置核实图源和时间，参考图与彩稿须同款同构图，整台图和参考图必须具有相同像素密度和方向。仅查找平移，不校正旋转、透视或缩放。两件合为一张参考图时，相对位置也必须一致。输出 overview.png 与 placement.json；唯一高相关候选另有 alignment.png。空台、相似候选、细节不符或文件变化时不得推断坐标。仅人工复核用，不可把像素当作机台坐标。
`node scripts/uv_port.cjs frame` 仅在明确要求单帧、相机独立且 PrintExp、接收器和 Viewer 已退出时使用。不要替用户停进程。IKapC 只采单帧，不改触发模式，不移动机头。实机采帧未验证。不能以采帧替代整台扫描。


## 本机原生端口服务
在 Skill 目录用 `node scripts/uv_port.cjs serve` 启动，仅监听 127.0.0.1:19100，一小时后关闭。启动时可追加整台扫描、参考扫描、对应彩稿三个绝对路径启用 locate。另一个进程用 `node scripts/uv_port.cjs call status` 调用，可替换为 capabilities、queue、apps、camera、locate 或 stop。camera 只枚举。locate 只读启动时指定的图，输出离线校样。每次业务请求启动独立进程重新验签验许可。
仅空体 POST /v1/动作。会话随机密钥保存在本机用户目录 AppData/Local/UVSkill/studio/gateway.key，退出后清理，勿分享。X-UV-Nonce 为毫秒时间戳、点、16 字节随机数的小写十六进制。X-UV-MAC 为 HMAC-SHA256(key, nonce + 请求路径) 小写十六进制。30 秒窗口内单次有效。X-UV-Reply 对 nonce + UTF-8 响应正文签名。拒绝浏览器跨域及任意命令。普通 serve 模式不开放机头、导入或投递操作。


## 19100 新扫描监听与已确认计划投递
普通 serve 绑定三张图时，call watch-locate 等待启动请求之后的整台 PNG 更新 30 秒，检查写入稳定、PNG 结束标记后执行定位。不会触发机头。普通模式不触发扫描。未签名及重放请求返回 403，使用 call 客户端自动签名。
只有按 references/port-only.md 完成具体 PRN 现场验收、plan 和单次 confirm 后，才可停止普通服务，另用 `node scripts/uv_port.cjs serve-plan 计划ID` 绑定唯一已确认计划。此时签名客户端 `node scripts/uv_port.cjs call print` 可能立即触发生产，仅允许执行一次。通过既有 submit 复核许可、计划、时效和接收端，禁止重新投递。用 call receipt 查询，异常只核对回执。网络接口不能创建、确认、改选计划或传入路径。文件传输不能证明实物打印完成。



## Windows UI Automation
仅对 PrintExp 允许 Windows UI Automation。普通服务 call controls 只读。仅在现场确认空闲、净空、间隙、联锁和单次扫描授权后，用 serve-scan "当前整台扫描PNG绝对路径" ONE_SCAN_READY 单独启动，两分钟内 call scan 仅一次。按控件名和 ID 定位，调用标准 Windows 按钮消息，可能立即运动。未经实机验证。只在新完成日志和新文件同时出现后报告观察到扫描，异常禁止自动重试。禁止调用内部 scan-once、坐标点击或自动打印。
