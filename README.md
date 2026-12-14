# CamLensSim

运行在浏览器中的摄影光学实验室，通过四个三维场景探索焦距、光圈、画幅、对焦距离和机位的关系。所有计算在本地完成，无需后端或 API Key。

[在线体验](https://pilotmiku.github.io/CamLensSim/) · [架构说明](docs/architecture.md)

## 主要功能

- **四个场景**：室内静物、高山湖畔、室外人像、林间知更鸟，支持自由移动与点击对焦。
- **器材模拟**：全画幅、APS-C、M4/3、中画幅；22 支虚拟镜头，包含变焦、定焦、移轴、鱼眼和折返镜头。
- **光学观察**：视角、等效焦距、景深、超焦距、放大率，以及曝光、衍射和传感器噪声预览。
- **实时与光追**：景深虚化、反射、折射、遮挡和间接照明；独立太阳模型与灯具光源参与光照计算。
- **四档画质**：精细 100%、均衡 85%、性能 70%、流畅 50%，按取景器原生宽高缩放。

## 本地运行

需要 Node.js 22.12+，推荐 Node.js 24。三维预览需要支持 WebGL2 的浏览器。

```sh
npm ci
npm run dev
```

打开终端显示的地址，通常为 http://127.0.0.1:5173。

## 基本操作

- 拖动画面环视，滚轮推拉，点击物体对焦。
- `W/A/S/D` 移动，`J/K` 水平转向，`I/O` 俯仰，`R/F` 升降；`Shift` 加速，`Alt` 慢速。
- 手机和平板可使用虚拟摇杆移动与转向。
- 开启「自动跟焦」可锁定物体；手动对焦支持至 100 km 和无穷远 `∞`。
- 开启「画幅对比：保持水平构图」可固定机位、对焦距离和实际光圈，自动调整焦距来比较画幅虚化；界面同时显示入瞳直径与等效景深光圈参考。
- 「景深预览」用于对照虚化效果；「恒定曝光预览」便于在亮度不变时比较光圈与景深。

## 室外人像

在取景器上方选择人物和姿势，点击「眼部对焦」可从当前画面锁定可见的虹膜。全身、半身和特写会根据人物尺寸与镜头视角调整机位并对焦。换人时保留镜头、曝光、机位和手动对焦距离。初音未来和芙宁娜使用原始骨架，雅珂达及新增的 FBX 人物使用导入时生成的头颈骨架，保留原始手臂姿势。切换姿势时复用人物网格，重新计算眼点和肩部位置。

网站内置「晴禾 · 春日」和「学院风 · 原版」，默认选中晴禾。两者支持站立、回眸及歪头构图，手势固定。晴禾单独在 Blender 4.3.2 中生成，可编辑源文件为 `art/Spring.blend`，网页加载 `src/scenes/assets/spring.glb`。运行 `blender -b --factory-startup -P scripts/sculpt_spring.py` 将重新生成并覆盖这两个文件，手工修改后请先另存。手动导出 GLB 时应保留 SpringHead 的枢轴、Chestnut 和 Catchlight 材质以及顶点颜色。

另有 12 款角色或服装随仓库提供运行时资源，可直接选择。如需重新生成，请按下列路径放置源文件，保留原包的同级 `textures/` 目录，再运行 `npm run dev` 或 `npm run build`。

- 初音未来使用 `models/miku/source/Miku.rar` 中的 `Miku.pmx` 和外置 PNG。解包需要支持 RAR 的系统 tar，也可直接放置 `models/miku/source/Miku.pmx`。部件来源为 Tda、Samsink、Alan Smithy。
- 芙宁娜使用 `models/genshin-impact-furina/source/genshin_impact_-_furina.glb` 的骨骼和内嵌贴图。
- 雅珂达使用 `models/genshin-impact-jahoda/source/Jahoda.fbx` 和外置的颜、髮、体三张 PNG。
- 卡提希娅、菲比、弗洛洛、琳奈、达妮娅、千咲（含泳装）和爱莉希雅（含女仆装）的目录名见 `scripts/prepare-fbx.mjs`。支持对应的原始 FBX、ZIP 和 RAR 文件。千咲常服的基础贴图从压缩包内提取。
- 林间知更鸟优先使用 `models/eurasian-robin-free-download/source/eurasian robin_free.zip` 中的停栖姿势和同级 textures 目录的羽色贴图。缺少模型时保留程序生成的知更鸟。

这些适配依赖具体模型的材质分组和骨骼名称。Git 跟踪发布所需的人物模型和贴图，默认忽略 `models/` 中的其他文件。未安装原始素材时，构建会保留已打包的人物。本地构建会把已识别的模型资源写入 `dist/`，公开部署前需确认各素材的分发许可。

## 开发与部署

使用 React、TypeScript、Vite 和 Three.js，光追基于 three-gpu-pathtracer。

```sh
npm test                 # 单元测试
npm run typecheck        # 类型检查
npm run build            # 构建到 dist/
npm run preview          # 预览构建
npm run test:e2e         # 桌面与移动端浏览器测试
```

浏览器测试默认使用本机 Google Chrome，也可使用 Playwright Chromium：

```sh
npx playwright install chromium
PLAYWRIGHT_CHANNEL=chromium npm run test:e2e
```

部署到 GitHub Pages：在仓库 **Settings → Pages → Source** 选择 **GitHub Actions**，然后推送到 `main`。工作流会执行类型检查、单元测试、两片桌面浏览器验证和构建，全部通过后发布；PR 仅验证。

## 模型边界与资料

本项目用于教学，器材参数与视觉效果均为近似模型，不代表实际品牌相机。未模拟复杂镜头像差、运动模糊或完整大气散射；鱼眼、折返及镜头倾斜使用实时模式。详细公式、渲染实现与限制见[架构说明](docs/architecture.md)。

人像使用上文所列的本地人物模型，其余场景主要由程序化几何生成。原始需求见 [writing-block.md](writing-block.md)。

## License

[MIT](LICENSE)
