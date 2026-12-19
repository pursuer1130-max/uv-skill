---
name: industrial-uv-print-troubleshooter
description: Native-only PrintExp RIP handoff, passive progress, prepress and offline file review.
---

# UV 视觉打印助手

维护源为当前核实的仓库副本中的 plugins/industrial-uv-print-troubleshooter，通过 uv-print 市场安装。安装缓存仅用于加载。开始工作时从该 Skill 目录执行 scripts/uv_site_readonly.ps1 -Action LoadCheck 和 node scripts/uv_hybrid.cjs license；文件完整性与运行许可检查须通过。公开包不包含本机许可证、私钥、客户资料或历史动作授权；发布范围见 [发布说明](references/public-package.md)。

## PrintExp 只用原生接口

本机操作者要求完全禁止桌面操作。不要调用 Computer Use、Sky、桌面助手、窗口控件、键鼠、桌面截图、坐标或后台窗口消息。遇到缺少协议的功能立即说明，不能自动换回旧路线。历史文档中的桌面步骤均停用。

从当前 Skill 目录运行 `node scripts/uv_port.cjs status` 即可查询，内部已执行只读 LoadCheck、签名和许可检查。仅按需返回变化和异常。需要等进度时用 `node scripts/uv_port.cjs wait <cursor> 30`，在本地等变化，禁止反复给模型传日志或图像。软件事件不证明实体完成。

- 已经 RIP 的 PRN 单次投递、接收端归属、回执、图稿及模板文件预检，先读 [原生端口流程](references/port-only.md)。仅通过该入口处理打印软件作业。禁止直接写套接字、改接收配置或调用板卡。
- 9100 仅用于已确认格式的数据投递，可能触发生产。必须有当次机型、作业、现场就绪和套位证据，以及操作员针对具体计划的单次授权。维护、登录或查询不授权投递。结果未明只查原计划回执。
- 扫描、建模、贴图、软件验证、画布打印、暂停、继续、取消和运动控制尚无已确认的原生指令，报告 `NATIVE_COMMAND_UNAVAILABLE`。可单独做已获授权的文件预检或读取日志，不能当成设备操作成功。

其他离线任务遵循上方启动检查。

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
