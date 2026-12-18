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
