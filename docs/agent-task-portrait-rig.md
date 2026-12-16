# 任务提示词（P2）：给人物加骨架，让 10 个角色能摆姿势

> 用法：把「=== 提示词开始 ===」到「=== 提示词结束 ===」之间的全部内容，原样发给编码 agent。
> 前置：建议先跑完 P0（`docs/agent-task-portrait-materials.md`）和 P1（`docs/agent-task-portrait-p1.md`）。本任务不依赖它们，但同时改会很难判断是谁引入了问题。

=== 提示词开始 ===

# 任务：给 CamLensSim 的人物模型加骨架，让角色能真正摆姿势

## 背景

项目在 `/Users/david/CamLensSim`，浏览器里的摄影光学模拟器（React + TypeScript + Vite + Three.js，光追用 three-gpu-pathtracer）。「室外人像」场景有 14 个角色。

**现在的问题**：除了初音（PMX 自带 287 根骨骼）和芙宁娜（GLB 自带骨骼），其余 10 个角色**只有 2 根骨头**——`src/scenes/portraitActors.ts:206-211` 造了一个 `base` + 一个叫 `Head` 的脖子骨，权重是 `prepare-fbx.mjs:118-122` 里按 Y 高度算的一条平滑带。

后果：`src/scenes/portraitRig.ts:27-30` 对非 PMX 模型只做 `root.getObjectByName('Head').quaternion.copy(turn)` 就 return。**身体完全刚性**，双臂保持着建模时的 A-pose 向两侧张开、五指张开。全身构图下就是橱窗假人。四个姿势本质上是"同一个立牌换个朝向"。

**目标**：把这 10 个角色换成标准人形骨架，让 4 个姿势真正动起来（头、颈、肩、上臂、肘、腕、脊柱、髋、膝）。

## 先看清楚当前管线（重要）

1. `scripts/prepare-fbx.mjs` 离线把 FBX/GLB 压成 `models/prepared/<id>/actor.bin`：
   - 顶点被归一化到「**眼睛中心 = 原点**，眼睛离地 1.57552m」，所以所有角色眼高一致
   - 二进制布局：`[u32 headerLen][header JSON 补齐 4 字节][pos+normal+uv 交织 32B/顶点][head 权重 4B/顶点][索引 u32]`
   - header 是 `{ groups: [{kind, map, start, count}], vertices }`
2. `src/scenes/preparedMesh.ts` 按上面布局解析，`src/scenes/portraitActors.ts:193-213` 组装成 2 骨 `SkinnedMesh`。
3. `src/scenes/portraitOcclusion.ts` 的顶点 AO、`landmarks()` 的眼点测量、`portraitFraming.ts` 的构图，都建立在这套几何之上——**不要破坏它们**。

## 骨架规范（必须严格照做，这是代码驱动骨骼的唯一契约）

18 根骨骼，命名和层级固定，`_L`/`_R` 后缀：

```
Hips
├─ Spine
│  └─ Chest
│     ├─ Neck
│     │  └─ Head
│     ├─ Shoulder_L → UpperArm_L → LowerArm_L → Hand_L
│     └─ Shoulder_R → UpperArm_R → LowerArm_R → Hand_R
├─ UpperLeg_L → LowerLeg_L → Foot_L
└─ UpperLeg_R → LowerLeg_R → Foot_R
```

约束：

- 每个顶点**最多 4 个骨骼影响**，权重归一化到 1，不允许出现零权重顶点
- `Head` 骨必须是所有眼部（`surface === 'eye'`）顶点的唯一主导骨，否则 `landmarks()` 的虹膜定位会坏
- 静止姿势（rest pose）必须**保持模型原来的 A-pose**，不要为了绑骨把手臂掰下来——归一化和 AO 都建立在原始几何上
- 允许每角色一个 `models/prepared/<id>/rig.json` 覆盖关节位置（Q 版和写实角色的头身比差别很大，一套固定偏移量不够用）

## 数据格式：复用 miku.bin 的布局，不要发明新格式

`portraitActors.ts:71-73` 里已经有现成的解析代码可以照抄：

| 块 | 偏移 | 大小 |
|---|---|---|
| header JSON | 4 | `headerLen - 4` |
| pos+normal+uv（交织） | `offset` | 32 B/顶点 |
| **skinIndex（u16×4）** | `offset + vertices*32` | 8 B/顶点 |
| **skinWeight（f32×4）** | `offset + vertices*40` | 16 B/顶点 |
| index（u32） | `offset + vertices*56` | 12 B/三角 |

header 里新增 `bones: [{ name, parent, position: [x,y,z], rotation?: [x,y,z,w] }]`（沿用 `src/scenes/portraitRig.ts:4` 的 `Joint` 结构，`parent` 用索引，-1 表示根）。原来的 `head` 权重块被 `skinIndex`/`skinWeight` 取代。

`src/scenes/portraitActors.ts` 的 `importedActor()` 改成用 `bones` 建 `THREE.Skeleton` 并 `bind`，删掉写死的 `neck.position.set(0, -0.075, -0.05)`。

## 两条实现路线，先做技术验证再决定

**本机没有安装 Blender**（`which blender` 为空，`/Applications` 里也没有）。所以有两条路：

### 路线 B（推荐先试）：程序化蒙皮，不装任何东西

在 `prepare-fbx.mjs` 里直接算权重：

1. 用归一化空间推导关节位置：眼睛中心在原点、地面在 `y = -1.57552`，颈根、肩、肘、腕、髋、膝、踝按比例推出；再用包围盒和皮肤组（`kind === 'skin'`）的 bbox 修正。手肘/手腕可以沿 A-pose 的手臂方向（肩→外下方约 35–45°）按包围盒宽度定位。
2. 权重用「顶点到骨骼线段的距离」做反距离加权，只在关节附近做窄带混合（避免肩部塌陷），每个顶点取最近的 4 根骨、归一化。
3. 头发：整体刚性绑到 `Head`（长度超过颈根的部分按高度渐变到 `Chest`）；裙摆和长披风按高度渐变到 `Hips`/`UpperLeg`；耳饰、发卡这类小配件刚性绑到最近的骨。

优点：确定性、可测试、无二进制依赖、不动顶点顺序（`mergeVertices` 前后都在同一套几何上算）。缺点：肩部/腋下在关节角度大时会塌，需要靠窄带混合和限制旋转角度控制。

### 路线 A（质量上限更高，需要装 Blender）

```sh
brew install --cask blender     # 需要用户授权，可能被拦截
blender --background --python scripts/rig.py
```

在 Blender 里自动权重（`ARMATURE_AUTO`）+ 手工修头发/裙摆，导出 GLB，再把权重回填到归一化几何上。回填时注意顶点顺序和 `mergeVertices` 的交互，必须验证没有接缝。

**决策规则**：先只做 `cartethyia` 一个模型，两条路线各出一张 85mm 和一张 24mm 截图对比，选效果好的那条再铺开到全部 10 个。**不要一上来就批量处理。**

## 姿态系统要跟着扩展

现在 `src/scenes/portraitOptions.ts:29-34` 的 `stances` 只有 `body/turn/tilt/arm` 四个自由度。加骨架后必须扩展，否则等于白绑：

- 给 `stances` 增加可选字段：`spine`（脊柱扭转）、`hip`（髋部转动）、`knee`（膝盖微屈）、`shoulder`（肩胛）
- `poseRig` 新增标准骨架分支：`Head` 全量、`Neck` 约 30%、`Chest`/`Spine` 分担剩余扭转、`UpperArm` 绕 Z 轴、`LowerArm` 弯曲、`Hand` 微调、`UpperLeg` 随 `hip` 反向补偿让脚不滑
- 现有 4 个姿势的观感要重新调（绑骨后原来的角度会显得不对）
- `supportsOpenArms` 现在只放开 `miku`/`furina`，绑完骨后应该全部放开

## 验收标准（必须逐项给出数据）

1. `relaxed` 姿势下，**双臂自然下垂**：手部顶点到身体中线的水平距离 < 0.35m（现在 A-pose 约 0.5m 以上）。给每个角色报这个数字。
2. **肩部不塌**：上臂旋转 40° 时，肩峰处顶点不出现"糖纸收缩"（渲染 24mm 全身图目视 + 报腋下最窄处的厚度变化）。
3. **头发跟头走**：`lookBack` 姿势下，头发不穿脸、不与下颌交叉；`tilt` 姿势下发际线不错位。
4. **眼点不坏**：`landmarks()` 仍能正确找到虹膜，`npm test` 里「initial focus ray reaches the model's actual eye」仍然通过。
5. **AO 不坏**：换姿势后顶点色仍然更新，`portraitOcclusion` 的耗时不超过现在的 1.3 倍。
6. **性能**：加载时间不超过现在的 1.5 倍；换姿势不出现 > 300ms 的长任务（用 `PerformanceObserver({entryTypes:['longtask']})` 量）。
7. `npm run typecheck` / `npm test` / `npm run build` / `npm run test:e2e` 全绿。

## 硬约束

1. **不要动 `spring` 和 `academy`**。`spring.glb` 是 450k 面、73 个 mesh、0 skin 的静态雕塑（挥手姿势），给它绑骨是另一件事；`academy` 是程序化角色，有自己的头节点。本任务只处理 `models/prepared/*/actor.bin` 对应的 9 个模型 + `jahoda`。
2. **不要动 `miku` 和 `furina`**，它们已有真实骨骼（287 根），`modeling.test.ts:156` 还断言着这个数字。
3. `models/` 在 `.gitignore`，不要提交任何二进制资产。`prepare-*.mjs` 的脚本改动要提交，产出的 `.bin` 不提交。
4. `src/renderer/pathTracingScene.ts:114` 会跳过非 `MeshStandardMaterial` 的材质，不要引入自定义 shader；`:134` 光追会 `clone()` 材质。
5. 不要为了让测试通过而改 `e2e/` 断言。如果 `modeling.test.ts` 里有断言写死了"2 根骨骼"，可以改成表达新意图，并在报告里说明。
6. 只改必要文件，不动其它三个场景。

## 交付

1. **先交技术验证报告**：`cartethyia` 两条路线各一张 85mm + 一张 24mm 对比图，说明选了哪条、为什么、代价是什么。**这一步做完停下来等确认，不要直接铺开。**
2. 铺开后每个角色给：手部水平距离、加载耗时、换姿势长任务耗时、24mm 全身图路径。
3. 报告里列出最终骨架的关节位置表（每角色），方便以后加模型时对照。
4. 每个阶段单独提交，commit message 用祈使句，风格跟现有 `git log` 一致。

## 明确不要做的事

- 不要换模型、不要下载新模型
- 不要加待机动画 / 眨眼 / 呼吸（会和光追累积冲突，单独排期）
- 不要顺手改眼睛 clearcoat、头发 anisotropy、阴影精度（P1 已处理）
- 不要改 `portraitFraming.ts` 的构图逻辑
- 不要引入新的运行时依赖（蒙皮只能用 three 自带的 `Skeleton`）

=== 提示词结束 ===
