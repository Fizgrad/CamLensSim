# 任务提示词：修复人像角色的材质分类、AO 与皮肤光照

> 用法：把下面「=== 提示词开始 ===」到「=== 提示词结束 ===」之间的全部内容，原样发给编码 agent。

=== 提示词开始 ===

# 任务：修复 CamLensSim「室外人像」场景的角色材质与光照

## 背景

项目在 `/Users/david/CamLensSim`，是一个跑在浏览器里的摄影光学模拟器（React + TypeScript + Vite + Three.js，光追用 three-gpu-pathtracer）。四个场景中最重要的是「室外人像」，它现在支持 14 个可切换角色（`src/scenes/portraitOptions.ts` 的 `characters`）：两个内置角色 `spring`（GLB 静态雕塑）、`academy`（程序化），以及 12 个导入模型（初音、芙宁娜、雅珂达 + 9 个 `models/prepared/*/actor.bin`）。

角色目前观感偏"假"。已经做过完整诊断，根因是三个工程问题，不是面数不够。你的任务是修掉它们。**不要**去改模型资产本身，**不要**换模型。

## 环境与验证

```sh
cd /Users/david/CamLensSim
npm run dev          # 127.0.0.1:5173，需要 WebGL2
npm run typecheck    # 必须通过
npm test             # 必须全绿
npm run test:e2e     # 必须全绿（Playwright，默认用本机 Chrome）
npm run build        # 必须成功
```

截图验证脚本骨架（自己写一个放 `/tmp` 或 `scripts/` 下，别提交）：

```js
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]', { timeout: 60000 });
await page.getByLabel('选择场景').selectOption('portrait');
await page.getByLabel('镜头预设').selectOption('prime-85');   // 也可 prime-24 看全身
await page.getByLabel('选择人物').selectOption('phrolova');
// 等角色真正加载完，不要用固定 sleep
await page.waitForFunction(v => document.querySelector('[data-testid="canvas-host"]')?.dataset.character === v, 'phrolova');
await page.getByTestId('image-frame').screenshot({ path: '/tmp/before.png' });
```

角色列表：`spring, academy, miku, furina, jahoda, cartethyia, phoebe, phrolova, lynae, denia, chisa, summer, elysia, maid`。姿势选择器是 `getByLabel('选择姿势')`，值有 `relaxed, lookBack, tilt, open`。

调试技巧：`window.__engine` 暴露了渲染器，`window.__engine.world.scene` 是当前场景，`window.__engine.invalidate()` 可以强制重绘。改完材质后必须调 `invalidate()`，否则截到的是旧帧。

## 任务 A（P0）：修复表面分类，别让皮肤变成布料

**问题**：`scripts/prepare-fbx.mjs:85-87` 用贴图文件名正则决定材质类型——含 `hair|bangs|头发` 判 hair，含 `face|脸` 判 skin，含 `metal` 判 metal，**其余全部 fallback 成 `cloth`**。

已用分组染色验证：`phrolova` 的第 0 组（28,089 面，覆盖脖子、胸、双臂、双手）被判为 `cloth`，于是她的皮肤用 `roughness 0.88 + sheen 0.19` 渲染，而脸（第 3 组，`skin`）用 `roughness 0.56`。同一具身体上两种材质，85mm 特写下能看出质感断层。9 个 prepared 模型共用同一套正则，同样风险。

**要求**：

1. 不要继续把贴图文件名当唯一依据。用几何 + 贴图联合判定，建议信号：
   - 几何：组的包围盒落在头部/手部区域，且该区域在模型上大面积外露
   - 贴图：采样该组 UV 覆盖的贴图像素，算平均色和明度方差——肤色区间窄、饱和低、明度高；布料通常明度方差大
   - 网格名/材质名作为加分项，而不是决定项
2. 保留人工复核入口：prepare 阶段输出一份 `id → group index → kind → 依据` 的映射表（写 `models/prepared/<id>/surfaces.json` 或打印到 stdout），方便以后加模型时直接改标注。
3. 硬性验收：`phrolova` 的脖子、胸、双臂、双手必须是 `skin`；`cartethyia`、`chisa`、`denia`、`lynae`、`summer`、`elysia`、`maid`、`phoebe` 至少不能出现"裸露皮肤被判 cloth"。逐个用 85mm 截图对比，并在报告里列出每个角色修改前后的组分类差异。
4. 注意 `prepare-fbx.mjs` 里对特定模型有硬编码跳过列表（`denia`、`summer` 的材质索引），改分类逻辑时不要破坏它们。

## 任务 B（P0）：给 spring 和 academy 补上 AO

**问题**：`src/scenes/portraitActors.ts:235-237` 对 `spring`/`academy` 提前 return，跳过 `shadePortrait`；而 `src/scenes/portraitOcclusion.ts:23` 的 AO 只收集 `SkinnedMesh`。`spring` 是 73 个普通 `Mesh`，`academy` 是 172 个，所以这两个角色**一点 AO 都没有**：发际线不压暗额头、下颌不压暗脖子、袖子不压暗肩。这是它们看起来像贴纸的主要原因。

**要求**：

1. 让 `shadePortrait` 支持普通 `Mesh`：没有骨骼的走 `mesh.matrixWorld` 直接变换顶点；有骨骼的继续用 `posedGeometry`（`portraitOcclusion.ts:6`）。
2. `setActorPose` 里 `spring`/`academy` 的分支也要跑 AO，不要提前 return 掉。
3. 性能：`spring` 450k 面 / 73 mesh，`academy` 546k 面 / 172 mesh，比导入模型重 5–10 倍。AO 现在是 20 方向 × 512² 软件光栅化 + 全顶点遍历，同步跑在主线程。要求：
   - 换角色/换姿势时不要出现 > 250ms 的长任务（用 `PerformanceObserver({entryTypes:['longtask']})` 量）
   - 允许"先出画面、AO 用 `requestIdleCallback` 补"，但补完必须 `invalidate()` 重绘
   - 允许降采样（如 12 方向 / 256²），但不能把现有导入角色的 AO 质量明显拉低
4. 注意 `portraitOcclusion.ts:95` 有个 `Math.min(0.44, ...)` 的暗部上限，`spring` 的皮肤本来就白，调高上限会脏，先别动。

## 任务 C（P0）：皮肤次表面 + 曝光

**问题**：`src/scenes/portraitMaterials.ts:5` 的 `skin: [0.56, 0, 0.075, 0.025]` 是纯 PBR，全项目搜不到 `thickness`/`transmission`/`attenuation`。配合 `src/scenes/portrait.ts:110-111` 的 `HemisphereLight 0.9` + `DirectionalLight 2.7`，以及 `src/renderer/SimulatorRenderer.ts:42` 的 `BASE_EXPOSURE = 0.85` + ACES，浅肤色角色直接顶到白：爱莉希雅整张脸接近 (255,245,240)，芙洛洛的胸和手臂几乎纯白，鼻梁、颧骨、下颌没有血色过渡。

**要求**：

1. 给 `skin` 加次表面近似，优先用 `MeshPhysicalMaterial` 的 `thickness + attenuationColor + attenuationDistance`（薄处透红）；如果和光追/性能冲突，用 `sheen` 近似也行，但要说明理由。
2. 解决过曝，但**不要**简单把整场压暗——这个项目本身就在模拟曝光，压暗会破坏其它三个场景。只针对人像：可以调 `portrait.ts` 的太阳强度/半球光配比，或在 `portraitMaterials` 里给 skin 降一点 base 亮度。
3. 硬性验收：85mm 下 `elysia`、`phrolova`、`miku` 的脸部**最亮像素不超过 250**（用 Pillow 采样脸部区域算），同时鼻梁/颧骨/下颌能看到色相过渡（不是单纯的明度渐变）。白平衡不能被改偏。

## 硬约束（违反会导致功能回退）

1. `src/renderer/pathTracingScene.ts:114` 会跳过任何既不是 `MeshStandardMaterial` 也不是 `MeshBasicMaterial` 的材质——**不要引入自定义 shader 材质或 toon 材质**，否则光追模式下角色整个消失。`MeshPhysicalMaterial` 是 `MeshStandardMaterial` 的子类，可以放心用。
2. `pathTracingScene.ts:134` 光追会 `clone()` 材质，所以效果不能只靠 `onBeforeCompile` 或自定义 uniform，必须落在材质的标准参数或贴图上。
3. `models/` 在 `.gitignore` 里，**不要提交任何二进制资产**，也不要新增 `models/` 下的跟踪文件。
4. 不要为了让测试通过而修改 `e2e/` 里的断言。测试挂了说明改错了。
5. 只改必要文件，不要顺手重构无关代码，不要动其它三个场景。

## 交付

1. 三个任务分别提交（commit message 用祈使句，风格跟现有 `git log` 一致）。
2. 报告里必须包含：
   - 每个任务改了哪些文件、关键改动是什么
   - 每个角色修改前后的 85mm 截图路径（至少 `phrolova`、`elysia`、`cartethyia`、`spring`、`academy`、`miku`）
   - 换姿势的长任务耗时（改前 / 改后），以及 `spring`、`academy`、`denia` 三个最重的角色
   - `npm run typecheck` / `npm test` / `npm run test:e2e` / `npm run build` 的结果
3. 如果某一项做不到或需要取舍，**停下来说明原因**，不要用降级方案糊过去。

## 明确不要做的事

- 不要换模型、不要下载新模型、不要动 `models/` 里的任何文件
- 不要加待机动画/眨眼（会和光追累积冲突，另有排期）
- 不要改眼睛 clearcoat、头发 anisotropy、阴影贴图精度（这些是下一阶段）
- 不要改 `portraitFraming.ts` 的构图逻辑

=== 提示词结束 ===
