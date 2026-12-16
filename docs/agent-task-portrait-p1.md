# 任务提示词（P1）：人像角色的眼睛、头发、阴影与边缘质量

> 用法：把「=== 提示词开始 ===」到「=== 提示词结束 ===」之间的全部内容，原样发给编码 agent。
> 前置：建议先跑完 `docs/agent-task-portrait-materials.md`（P0）。若 P0 已完成，本提示词开头已要求不得回退其改动。

=== 提示词开始 ===

# 任务：修复 CamLensSim 人像角色的眼睛、头发、阴影与边缘质量

## 背景

项目在 `/Users/david/CamLensSim`，浏览器里的摄影光学模拟器（React + TypeScript + Vite + Three.js，光追用 three-gpu-pathtracer）。「室外人像」场景支持 14 个角色，85mm 特写下有四类渲染瑕疵非常显眼，全部属于材质参数和后处理层面，**不需要动模型资产、不需要 Blender**。

如果此前的 P0 任务（表面分类 / AO / 皮肤次表面，见 `docs/agent-task-portrait-materials.md`）已经完成，**不要回退那些改动**，在它们的基础上继续。改之前先 `git log --oneline -8` 和 `git diff` 确认当前状态。

## 环境与验证

```sh
cd /Users/david/CamLensSim
npm run dev          # 127.0.0.1:5173，需要 WebGL2
npm run typecheck && npm test && npm run build && npm run test:e2e
```

截图脚本骨架（放 `/tmp` 或 `scripts/.tmp-*.mjs`，不要提交）：

```js
import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]', { timeout: 60000 });
await page.getByLabel('选择场景').selectOption('portrait');
await page.getByLabel('镜头预设').selectOption('prime-85');
await page.getByLabel('选择人物').selectOption('miku');
await page.waitForFunction(v => document.querySelector('[data-testid="canvas-host"]')?.dataset.character === v, 'miku');
await page.getByTestId('image-frame').screenshot({ path: '/tmp/before-miku.png' });
```

角色：`spring, academy, miku, furina, jahoda, cartethyia, phoebe, phrolova, lynae, denia, chisa, summer, elysia, maid`。姿势 `getByLabel('选择姿势')`：`relaxed, lookBack, tilt, open`。

**重要**：渲染器静止时不占 RAF，改完材质必须调 `window.__engine.invalidate()` 强制重绘，否则截到的是旧帧。`window.__engine.world.scene` 是当前场景，可以用来运行时改材质做 A/B 对比。

## 任务 A（P1）：眼睛不再是玻璃珠

**问题**：`src/scenes/portraitMaterials.ts:11` 的 `eye: [0.22, 0, 0, 0.75]`，配 `:59` 的 `clearcoatRoughness: kind === 'eye' ? 0.085 : 0.24`。整颗虹膜被一层镜面白高光盖住，瞳孔几乎看不见——初音、芙宁娜的特写最明显，眼睛读起来像玻璃珠而不是眼睛。

**要求**：

1. 让虹膜可读：降低 clearcoat 强度、提高 clearcoatRoughness，让高光收缩成有形状的小块而不是铺满。建议起点 `clearcoat ≈ 0.2`、`clearcoatRoughness ≈ 0.18`，具体数值自己调。
2. 高光必须**随光源和机位变化**。当前效果接近"贴了个白点"，如果发现是贴图里烘焙的高光造成的，说明清楚。
3. 可以给虹膜加极轻的 `thickness`/`attenuation` 制造一点通透感，但不要做出玻璃球的折射。
4. **验收**：85mm 下 `miku`、`furina`、`cartethyia`、`phrolova` 的瞳孔清晰可见；旋转机位（改 `prime-85` 到 `prime-50` 或拖动画布）时高光位置明显移动。给出前后对比图。
5. ⚠️ **会撞到一条已有断言**：`src/scenes/modeling.test.ts:163` 有 `expect(material('eye').clearcoat).toBeGreaterThan(0.5)`。改完参数这条会挂。请把断言改成表达新意图（例如 `clearcoatRoughness > 0.1` 且 `clearcoat < 0.4`），并在报告里说明这是有意修改，不是为了让测试通过而放宽。

## 任务 B（P1）：头发各向异性方向是错的

**问题**：`src/scenes/portraitMaterials.ts:60-61` 对**所有**发束用同一个 `anisotropyRotation: Math.PI / 2`，但每根发束的切线方向都不同。初音双马尾上能看到一条条**金色细线**沿着发束边缘走，方向和发丝对不上，像镶了金线。

**要求**（三选一，自己判断哪个效果最好，说明选择理由）：

1. **推荐**：关掉 anisotropy，改 `roughness ≈ 0.35` + `clearcoat ≈ 0.1`，并用发丝贴图的亮度梯度生成一张沿发束方向的法线/粗糙度细节图，让高光呈柔光带。
2. 保留 anisotropy，但给每个角色一个手工标定的 `anisotropyRotation`（14 个角色，可接受），或者按发束 UV 岛的主方向算。
3. 只在 `miku`/`furina` 这类有明显发束方向的模型上开 anisotropy，其余关掉。

**验收**：`miku` 双马尾、`cartethyia` 长发、`phrolova` 长发上不再出现金色细线；高光是沿发束方向的柔光带。前后对比图。

## 任务 C（P1）：阴影在脸上打出方块

**问题**：`src/scenes/portrait.ts:117-119` 用 2048² 的 shadow map 覆盖 8×8 米的 `shadow.camera`（`left/right ±4`），每 texel ≈ 3.9mm，而刘海是薄片几何，导致自阴影 acne。初音的额头和鼻梁上是清晰的**阶梯状色块**，`elysia`、`chisa` 也有。

**要求**：

1. 收紧 `sun.shadow.camera` 到人物实际范围（约 ±1.3m 足够），或给人物单独加一盏只覆盖头部/上半身的近距离平行光（不要影响地面和背景的光影一致性）。
2. `shadow.bias` 现在是 `-0.00015`、`normalBias` 是 `0.0025`，一起重新调，目标是"没有 acne、也没有 peter-panning（阴影和物体脱离）"。
3. 如果收紧 camera 后人物走出阴影范围，要处理（比如按人物位置动态移动 shadow camera 的 target），不能出现"走出范围就没有阴影"。
4. **验收**：85mm 下 `miku` 额头刘海的投影边缘无方块、过渡宽度 ≥ 3 个像素；`elysia`、`chisa` 脸颊无块状阴影；地面投影仍然贴脚。前后对比图。

## 任务 D（P1）：发丝边缘是阶梯锯齿

**问题**：`src/scenes/portraitMaterials.ts:64` 全局 `alphaTest: 0.12`。发丝贴图的 alpha 边缘在 mipmap 下被裁成硬边像素阶梯，刘海末梢明显，机位移动时会闪烁。

**要求**：

1. 把 `alphaTest` 提高到 0.35–0.5（至少对 `hair` 单独设，不要影响 `glass`/`eye` 等需要半透明的表面）。
2. 给头发贴图设 `map.anisotropy = 8`（渲染器 `maxAnisotropy` 允许时）。
3. 可以考虑 `material.alphaToCoverage = true` 配合 MSAA，如果当前渲染器开了 MSAA 的话；没开就用纯 alphaTest 方案。
4. **验收**：85mm 下刘海末梢无阶梯锯齿；两个不同机位各拍一张，边缘不闪烁。前后对比图。

## 任务 E（P1）：spring 的眼睛高光是焊死的几何体

**问题**：`src/scenes/assets/spring.glb` 里有 `Catchlight`、`Glint`、`Glint.001` 这些**独立的白色网格**，它们是几何化的高光，固定在眼球上，不随光源和机位变化。`src/scenes/studioPortraits.ts:30` 还把 `Chestnut`/`Catchlight` 标成 `eye` 表面。在一个摄影模拟器里，眼里永远那一块白点非常违和。

**要求**：

1. 加载后隐藏或剔除这些高光网格（`Catchlight`、`Glint*`），让真实 clearcoat 出高光。
2. 隐藏后如果眼睛显得死板，用任务 A 的参数补偿，但不要把它们放回来。
3. 确认 `academy`（程序化角色）不受影响。
4. **验收**：`spring` 转动相机时眼里高光位置变化；眼睛仍然有神。前后对比图。

## 硬约束

1. `src/renderer/pathTracingScene.ts:114` 会跳过任何既不是 `MeshStandardMaterial` 也不是 `MeshBasicMaterial` 的材质——**不要引入自定义 shader / toon 材质**，否则光追模式下角色整个消失。`MeshPhysicalMaterial` 是子类，安全。
2. `pathTracingScene.ts:134` 光追会 `clone()` 材质，效果不能只靠 `onBeforeCompile` 或自定义 uniform，必须落在标准材质参数或贴图上。
3. `models/` 在 `.gitignore`，不要提交二进制资产，也不要改 `models/` 下的文件。
4. 不要为了让测试通过而改 `e2e/` 的断言。
5. 不要回退 P0 的改动（如果已做）。
6. 只改必要文件，不动其它三个场景。

## 交付

1. 每个任务单独提交，commit message 用祈使句，风格跟现有 `git log` 一致。
2. 报告必须包含：
   - 每个任务改了哪些文件、最终参数值（前后对照表）
   - 每个任务的 85mm 前后截图路径，至少覆盖 `miku`、`elysia`、`cartethyia`、`phrolova`、`spring`
   - 任务 B 里你选了哪个方案、为什么
   - `npm run typecheck` / `npm test` / `npm run build` / `npm run test:e2e` 结果
3. 某一项做不到或需要取舍，**停下来说明原因**，不要用降级方案糊过去。

## 明确不要做的事

- 不要换模型、不要下载模型、不要动 `models/`
- 不要加待机动画 / 眨眼 / 呼吸（会和光追累积冲突，单独排期）
- 不要做骨架绑定、不要改 `portraitRig.ts`（需要 Blender，单独排期）
- 不要改 `portraitFraming.ts` 的构图逻辑
- 不要调皮肤次表面和曝光（P0 已处理）

=== 提示词结束 ===

## 附：下一阶段（不在本提示词范围）

**骨架与动作**：`portraitRig.ts:27-30` 对非 PMX 模型只转 Head 就 return，9 个 prepared 模型的身体完全刚性，双臂保持建模时的 A-pose；`spring.glb` 里 0 个 skin、0 个动画，是挥手姿势的静态雕塑。这一项需要 Blender 离线绑一套人形骨架（Mixamo / UE 骨架）+ 重新导出 GLB，属于资产管线工作，不适合和材质修复混在一起。
