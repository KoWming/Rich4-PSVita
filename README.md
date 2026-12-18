# 《大富翁 4 · 高清重制版》PlayStation Vita 原生移植版 (`RICH4VT01`)

> **上游项目声明**：本项目基于开源仓库 **[iam567/rich4-renew-app](https://github.com/iam567/rich4-renew-app)**（《大富翁 4》高清重制版规则引擎与重制内容）进行 PlayStation Vita 平台原生移植。
>
> **AI 辅助移植声明**：本项目的 PS Vita C11 原生宿主运行时、`SceGxm` 硬件渲染与压缩纹理管线、安卓 1.4.2 横屏 UI 1:1 还原、操控适配、性能优化与自动化发布流程均**由 AI 辅助完成移植与调优**。

无需浏览器 WebView，也无需安装 `libshacccg.suprx`、`kubridge.skprx` 等任何外部着色器/内核插件；安装包已启用 `ATTRIBUTE2=12`（+109 MiB 扩展内存模式），可在变革（HENkaku / Enso）**PS Vita / PS TV** 实机与 **Vita3K** 模拟器上以原生 `960×544` 60 FPS 流畅运行。

---

## 游戏运行真实 UI 截图 (`960×544`)

以下截图全部由当前 `v1.3.0` 版本引擎直接渲染导出：

| 主标题画面（高清底图与安卓 1.4.2 糖果按钮） | 新游戏设置（8 张原版图 + 11 张自制图 + 大富豪 + 即时制） |
| :---: | :---: |
| ![主标题画面](docs/screenshots/01_title.png) | ![新游戏设置](docs/screenshots/02_setup.png) |

| 原版横屏加载过场动画（三阶段异步预热 + 提示轮播） | 经典台湾地图（工具列、信息栏、四季月历与左下阶梯渐隐播报） |
| :---: | :---: |
| ![加载过场动画](docs/screenshots/03_loading.png) | ![经典台湾地图](docs/screenshots/04_taiwan_board.png) |

| 歌舞伎町夜景重制地图（动态街头行人、霓虹街区与右下托管栏） | 即时制模式（左上实时事件流、快捷道具抽屉、黄金秒表与实时排名） |
| :---: | :---: |
| ![歌舞伎町夜景](docs/screenshots/05_kabukicho_night.png) | ![即时制模式](docs/screenshots/06_realtime_mode.png) |

| 大富翁城 · 天际炸金花馆三局总结（高清牌面与抽水结算底栏） | 大富翁城 · 5×3 财神元宝拉霸机（免费游戏与黑曜石金骰子） |
| :---: | :---: |
| ![天际炸金花馆](docs/screenshots/07_casino_zjh.png) | ![财神元宝拉霸机](docs/screenshots/08_casino_slot.png) |

| 全国 60 股证券交易所（实时走势图与 3x 杠杆做多/做空） | 系统设置面板（完整对齐安卓 1.4.2 设置项与 PS Vita 按键适配） |
| :---: | :---: |
| ![证券交易所](docs/screenshots/09_stock_market.png) | ![系统设置面板](docs/screenshots/10_system_settings.png) |

---

## 核心特性与技术亮点

- **100% 复用上游原版规则内核**：零修改直接复用上游 [iam567/rich4-renew-app](https://github.com/iam567/rich4-renew-app)（`v1.4.2`）纯 TypeScript Generator 规则引擎，完整涵盖：
  - **8 张经典原版地图**：台湾、中国大陆、日本、美国、星座、武侠、恐龙、城市/假期；
  - **11 张重制与原创特色地图**：大富翁城（轮盘、骰宝、百家乐、21 点、德州扑克、牛牛、炸金花、5×3 拉霸机）、歌舞伎町（动态街头行人、路面电车、弹珠机/后台拉霸机）、重庆 3D 立交三层地图、盛世起航（陆地 + 大航海双图切换、行会任务、海雾探索）、开元盛世、清明上河、激情岁月等；
  - **多种玩法模式**：经典回合制、实时同步的 **即时制模式**、12 人跨城决战的 **全国大富豪模式** 与月度 **挑战模式**。
- **C11 + QuickJS-ng + SceGxm 60 FPS 原生架构**：
  - 使用离线预编译字节码（`assets/rich4_bundle.qbc`），免去掌机端冷启动 JS 解析开销；
  - 基于 `vita2d` / `SceGxm` 实现顶点色合批与 `CMD_QUAD_4V` 8 方向 45° 斜投影地块渲染；
  - 离线编码 GXM Morton 交错硬件压缩纹理 **BC1 / BC3（`R4TX`）**，显存占用降低 3.5×～4×，配合 PS Vita Core 1 / Core 2 双线程异步解码与 LRU 显存自动回收；
  - 60Hz VSync 对齐动画时钟、逐帧连续插值移动、临界阻尼弹簧播报滑落、地图切换前瞻预热与无卡顿淡入过渡。
- **全套原版音效、配乐与角色配音**：内置独立 `SceAudio` 多轨混音线程，支持 Ogg Vorbis 音效与 **1,374 条原版角色中文语音**，以及支持压栈/弹栈断点续播的 MP3 场景配乐。
- **简繁中文实时切换**：内置多字号 `RFTA v3` `L4A4` 描边字库（覆盖繁简日常用汉字与游戏全量符号），结合 `opencc-js` 在系统设置中随时一键切换 **简体中文 / 繁體中文**。
- **实体按键 + 前触屏全双模交互**：支持前触屏直接点击全部原版横屏 UI 与小游戏，同时也提供完整的 PS Vita 实体按键映射与 `○ / ×` 确认键互换。

---

## 安装与运行说明

### 运行环境要求
- **PS Vita / PS TV**：已安装 HENkaku / Enso 变革自制系统（3.60 / 3.65 均支持），**无需**安装 `libshacccg.suprx` 或任何额外插件。
- **模拟器**：支持 **Vita3K**（推荐 Vulkan 后端，`960×544` 原生比例）。

### 安装步骤
1. 前往本仓库的 **[Releases](../../releases)** 页面下载最新版本的 `Rich4-PSVita-v<版本号>.vpk`（例如 `Rich4-PSVita-v1.3.0.vpk`）。
2. 通过 USB 或 FTP 将 `.vpk` 传至 PS Vita，在 **VitaShell** 中选中并按确认安装（Title ID: `RICH4VT01`）。
   - **完整独立版 VPK**（约 `656 MiB`）：已内置经 GXM 硬件压缩优化的 `assets/rich4.pak`，安装后回到 LiveArea 点击气泡即可直接游玩。
   - **轻量核心版 VPK**（约 `16 MiB`）：若 Release 标注为轻量核心版，请额外将 `rich4.pak` 放置于主机 `ux0:data/Rich4/rich4.pak` 路径下，启动时会自动挂载识别（后续版本升级仅需覆盖安装轻量 VPK）。
3. 存档与设置数据路径：
   - 所有手动存档（6 槽位）、自动存档（槽位 0）、系统设置与图鉴进度均保存于 `ux0:data/Rich4/`，卸载或覆盖升级 VPK 时不会丢失进度。

---

## PS Vita 按键与触屏操作说明

| 按键 / 触屏 | 功能说明 |
| :--- | :--- |
| **`○` / `×` 键** | 确认 / 取消（投掷骰子、购地升级、关闭弹窗；可在系统设置中自由切换 `○` 确认或 `×` 确认） |
| **`□` 键 / `△` 键** | 局内快速打开 **卡片手牌** / **道具背包**；在银行与证券交易所中快速切换交易数量 |
| **`L` 键 / `R` 键** | 地图 **8 方向 45° 旋转视角**；在股市、商店、新游戏设置中快速切换分页或城市 |
| **十字键 / 左摇杆** | 光标移动；地图界面切换顶部工具列、调整 **1～3 颗骰子** 或切换右侧信息栏分页 |
| **右摇杆** | 自由平滑拖拽浏览全图房产、神明、陷阱与路障 |
| **`SELECT` 键** | 一键切换右下角 **四季照片月历 ↔ 全局小地图**；按住 `L + R + SELECT` 开关实时帧率/性能监控 |
| **`START` 键** | 打开系统菜单（存读档、资产总览、电脑托管开关、系统设置、返回标题） |
| **前触控屏幕** | **全程原生触控支持**：直接点击顶部工具列、右侧 4 分页信息栏、浮动 `GO!` 按钮、旋转/缩放钮、拖拽地图、点击地块查详情，以及所有原版小游戏与赌场界面 |

---

## 目录结构

```text
.
├── .github/
│   └── workflows/
│       └── release-vpk.yml     # GitHub Actions 自动构建、校验并发布带版本号 VPK 的工作流
├── docs/
│   └── screenshots/            # README 展示用的 960×544 实机运行截图
├── port/                       # PS Vita 原生移植工程
│   ├── CMakeLists.txt          # VitaSDK 交叉编译与桌面无头构建统一入口（读取根目录 VERSION）
│   ├── app/                    # QuickJS-ng 宿主、__r4 桥接 API、LRU 贴图管理与字节码加载
│   ├── runtime/                # C11 原生运行时（SceGxm 渲染器、软件光栅器、RFTA 字库、SceAudio 混音、R4PK/R4TX 解码与多线程纹理加载）
│   ├── platform/ & vita/ & desktop/  # 平台适配层（PS Vita 输入/存储/生命周期 & 桌面无头回归宿主）
│   ├── src/                    # PS Vita TypeScript UI 与渲染层（地图、动画、加载过场、经典与重制小游戏界面）
│   ├── sce_sys/                # PS Vita LiveArea 气泡图标、启动图与模板配置（RICH4VT01）
│   ├── assets/                 # 运行时静态资源（构建产出 font_atlas.bin / rich4_bundle.js / rich4_bundle.qbc / rich4.pak）
│   ├── assets_src/             # 头像、PS Vita 按键图标与 LiveArea 原始切图素材
│   ├── third_party/            # QuickJS-ng、stb_image、stb_vorbis、minimp3
│   ├── tools/r4_pack_bc.c      # 离线多线程 GXM Morton BC1/BC3 (R4TX) 纹理压缩器源码
│   └── tests/                  # SceGxm 故障恢复、顶点批处理与 RFTA 字库 C11 单元测试
├── tools/                      # 离线构建脚本（环境垫片、字库烘焙、资源归档、ESBuild 打包与回归截图）
├── VERSION                     # 项目发布版本号（如 1.3.0，CMake 与 GitHub Actions 自动读取）
├── LICENSE                     # GNU GPL v3.0 开源协议
└── README.md
```

---

## 从源码构建

### 依赖环境
- **Node.js 18+**（运行 `esbuild` 打包 TypeScript）
- **Python 3.10+** + `Pillow` + `numpy`（生成垫片、烘焙字库与资源打包）
- **GCC / CMake 3.16+** + `zlib`（桌面无头主机、字节码编译器与 C11 单元测试）
- **VitaSDK**（`VITASDK=/opt/vitasdk`，交叉编译 ARMv7 `eboot.bin` 并生成 `.vpk`）

### 构建命令

```bash
# 1. 拉取上游规则引擎源码（本地未包含时）并安装构建依赖
git clone --depth 1 --branch v1.4.2 https://github.com/iam567/rich4-renew-app.git upstream
cd upstream/game && npm ci && cd ../..

# 2. 生成 QuickJS-ng 垫片、烘焙 L4A4 多字号字库并打包游戏逻辑与 UI
python3 tools/gen_prelude.py
python3 tools/bake_font.py
node tools/build_bundle.mjs

# 3. 编译桌面端工具、预编译 QuickJS 字节码 (.qbc) 并运行 C11 GXM 单元测试
cmake -S port -B port/build-desktop -DR4_DESKTOP=ON
cmake --build port/build-desktop -j"$(nproc)"
./port/build-desktop/rich4_game --compile-bc port/assets/rich4_bundle.js port/assets/rich4_bundle.qbc

gcc -std=c11 -O2 -g -Wall -Wextra -Werror -fsanitize=address,undefined \
  -DRF3_VITA2D_GXM_WRAP_TEST=1 -Iport/tests/vita2d_gxm_stubs -Iport/runtime \
  port/tests/test_vita2d_gxm_recovery.c port/runtime/render_vita2d.c \
  port/runtime/rf3_font.c port/runtime/rf3_profile.c -lm -o /tmp/test_gxm && /tmp/test_gxm

# 4. 使用 VitaSDK 交叉编译并生成带版本号的 PS Vita .vpk
export VITASDK=/opt/vitasdk
export PATH="$VITASDK/bin:$PATH"
cmake -S port -B port/build-vita -DCMAKE_TOOLCHAIN_FILE="$VITASDK/share/vita.toolchain.cmake"
cmake --build port/build-vita --target rich4_game.vpk-vpk -j"$(nproc)"
VER=$(tr -d ' \r\n' < VERSION)
cp port/build-vita/rich4_game.vpk "Rich4-PSVita-v${VER}.vpk"
```

---

## GitHub Actions 自动构建与发布说明

仓库已内置自动化工作流 [.github/workflows/release-vpk.yml](.github/workflows/release-vpk.yml)，支持在版本更新提交时全自动完成依赖安装、字库烘焙、TS 打包、字节码预编译、C11 单元测试、VitaSDK 编译、VPK 完整性校验（CRC32 + `SCE\0` + `ATTRIBUTE2=12`）与 Release 发布：

- **自动触发发布方式**：
  1. 修改根目录 [VERSION](VERSION)（例如更新为 `1.3.1`）并提交推送至 `main` / `master` 分支；
  2. 或直接推送版本标签（例如 `git tag v1.3.1 && git push origin v1.3.1`）；
  3. 或在 GitHub Actions 页面手动触发 `workflow_dispatch`。
- **自动产出文件**：`Rich4-PSVita-v<版本号>.vpk` 与 `Rich4-PSVita-v<版本号>.vpk.sha256`（自动上传至对应 `v<版本号>` 的 GitHub Release 及 CI Artifact）。
- **关于 `rich4.pak` 资源包（617 MiB）的自动集成**：
  - 因 GitHub 单文件推送上限为 100 MiB，`port/assets/rich4.pak` 默认通过 `.gitignore` 忽略；
  - 若希望每次自动发布均生成**完整独立版 VPK**，只需任选其一方式提供 `rich4.pak`：
    1. 在本仓库创建一个标签为 **`pak-base`** 的 GitHub Release，将本地生成好的 `rich4.pak` 作为附件上传（GitHub Release 单文件支持最大 2 GiB）；工作流会自动通过 `GITHUB_TOKEN` 拉取并无压缩封入 VPK；
    2. 或在仓库 `Settings → Secrets and variables → Actions` 中配置变量/密钥 **`RICH4_PAK_URL`** 指向直链地址；
  - 若未配置上述任一项，工作流仍会正常构建并发布**轻量核心版 VPK**。

---

## 致谢与开源协议

- **上游规则内核与高清重制项目**：[iam567/rich4-renew-app](https://github.com/iam567/rich4-renew-app)（GPL-3.0-or-later）
- **基础开源组件**：[QuickJS-ng](https://github.com/quickjs-ng/quickjs)（MIT）、[VitaSDK](https://vitasdk.org/)、[libvita2d](https://github.com/xerpi/libvita2d)、[opencc-js](https://github.com/nk2028/opencc-js)、[stb](https://github.com/nothings/stb)、[minimp3](https://github.com/lieff/minimp3)
- **协议与版权声明**：本移植工程代码整体遵循 **GNU GPL v3.0 或更高版本**（详见 [LICENSE](LICENSE)）。《大富翁 4》原始角色、美术与语音版权归大宇资讯（Softstar Entertainment Inc.）所有，本项目仅供技术学习、跨平台移植研究与怀旧交流，严禁用于任何商业用途。
