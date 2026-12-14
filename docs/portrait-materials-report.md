# 室外人像材质与光照验收

在本机 Chrome、Metal、1440 × 1100 视口和 85mm 镜头下核对 14 个角色。原始截图、采样结果和长任务记录位于本机临时目录 `/private/tmp/portrait-qa/`，不随 Git 分发。每一对图的左侧为修改前，右侧为修改后。[对比总览](/private/tmp/portrait-qa/sheet.jpg) · [全身分区图](/private/tmp/portrait-qa/masks.png) · [逐组依据](/private/tmp/portrait-qa/surfaces.txt)

## A　皮肤分类

- `scripts/prepare-surfaces.py` 在既有 FBX 预处理之后只读分析三角形。以共享顶点划分连通区域，逐面取四个 UV 样本，结合眼部相对高度、横向范围、颜色、亮度离散程度和覆盖率。复核起点为脚本中的 `review` 和 `body_runs`。在安装 Pillow 和 NumPy 的环境中运行 `python3 scripts/prepare-surfaces.py` 可查看各组依据，加 `--json` 可导出候选区间供比对。
- `src/scenes/portraitSurfaces.json` 保存零基、左闭右开的面区间。`src/scenes/preparedMesh.ts` 检查原始组的起点、面数和贴图名，在内存中重排索引，保留同图不同材质、原始 UV、蒙皮和绕序。没有改动源 FBX 的表情过滤或 denia、summer 的跳过列表。
- 弗洛洛的 0 组包含身体、指甲、衣服、绷带和耳饰。源 body 的全部 7,066 面和 nail 的 176 面都包含在 skin 中。千咲常服的腿和袜子相连，复核时按袜口高度和 UV 颜色细分。绿色分区图只显示原 cloth 组，未画出原本就归类为皮肤、眼睛和发丝的组。

表中分子为从 cloth 改成 skin 的面数，分母为该原组的总面数。剩余面保留 cloth。编号均指拆分前的组。

| 角色 | 原 cloth 组中改成 skin 的面 | 修改前 | 修改后 | 换人时最长任务，毫秒 |
|---|---|---|---|---|
| spring | 分类不变 | [before/spring.png](/private/tmp/portrait-qa/before/spring.png) | [after/spring.png](/private/tmp/portrait-qa/after/spring.png) | 未单测 → 未检出 |
| academy | 分类不变 | [before/academy.png](/private/tmp/portrait-qa/before/academy.png) | [after/academy.png](/private/tmp/portrait-qa/after/academy.png) | 955 → 未检出 |
| denia | 4 组 7,318/19,804 | [before/denia.png](/private/tmp/portrait-qa/before/denia.png) | [after/denia.png](/private/tmp/portrait-qa/after/denia.png) | 555 → 108 |
| phrolova | 0 组 7,517/28,089 | [before/phrolova.png](/private/tmp/portrait-qa/before/phrolova.png) | [after/phrolova.png](/private/tmp/portrait-qa/after/phrolova.png) | 270 → 65 |
| elysia | 3 组 2,733/12,794 | [before/elysia.png](/private/tmp/portrait-qa/before/elysia.png) | [after/elysia.png](/private/tmp/portrait-qa/after/elysia.png) | 171 → 未检出 |
| miku | 分类不变 | [before/miku.png](/private/tmp/portrait-qa/before/miku.png) | [after/miku.png](/private/tmp/portrait-qa/after/miku.png) | 568 → 85 |
| cartethyia | 9 组 20,560/23,340 | [before/cartethyia.png](/private/tmp/portrait-qa/before/cartethyia.png) | [after/cartethyia.png](/private/tmp/portrait-qa/after/cartethyia.png) | 472 → 70 |
| phoebe | 3 组 522/18,562，5 组 130/25,147 | [before/phoebe.png](/private/tmp/portrait-qa/before/phoebe.png) | [after/phoebe.png](/private/tmp/portrait-qa/after/phoebe.png) | 442 → 76 |
| lynae | 2 组 8,564/32,642，4 组 7,376/33,438 | [before/lynae.png](/private/tmp/portrait-qa/before/lynae.png) | [after/lynae.png](/private/tmp/portrait-qa/after/lynae.png) | 674 → 102 |
| chisa | 3 组 846/36,234，4 组 12,914/35,266 | [before/chisa.png](/private/tmp/portrait-qa/before/chisa.png) | [after/chisa.png](/private/tmp/portrait-qa/after/chisa.png) | 517 → 79 |
| summer | 4 组 12,888/29,145，5 组 3,563/14,079，6 组 11,258/11,258 | [before/summer.png](/private/tmp/portrait-qa/before/summer.png) | [after/summer.png](/private/tmp/portrait-qa/after/summer.png) | 604 → 93 |
| maid | 1 组 1,454/23,009 | [before/maid.png](/private/tmp/portrait-qa/before/maid.png) | [after/maid.png](/private/tmp/portrait-qa/after/maid.png) | 138 → 未检出 |
| furina | 分类不变 | [before/furina.png](/private/tmp/portrait-qa/before/furina.png) | [after/furina.png](/private/tmp/portrait-qa/after/furina.png) | 201 → 70 |
| jahoda | 分类不变 | [before/jahoda.png](/private/tmp/portrait-qa/before/jahoda.png) | [after/jahoda.png](/private/tmp/portrait-qa/after/jahoda.png) | 808 → 145 |

## B　环境遮蔽与响应时间

- `src/scenes/portraitActors.ts`、`portraitOcclusion.ts`、`portraitVisibility.ts` 和 `portraitVisibility.worker.ts` 覆盖静态网格与蒙皮网格。普通网格按世界矩阵变换，蒙皮网格取姿势快照。保留 20 个方向、512² 深度缓冲和 0.44 暗部上限。换姿势取消旧任务，内置角色缓存已计算的姿势。
- `src/scenes/buildPortrait.ts`、`portraitBuild.worker.ts`、`studioPortraits.ts` 和 `textures.ts` 将学院风建模与雅珂达 FBX 解析移到后台。材质贴图使用异步解码和分帧上传。
- `src/components/Viewfinder.tsx` 和 `src/renderer/SimulatorRenderer.ts` 在换人时预编译材质，AO 完成后调用 invalidate 重绘。`src/renderer/pathTracingScene.ts` 让光追保留原顶点色，避免二次遮蔽。`src/scenes/portraitOcclusion.test.ts` 验证普通网格、非索引几何和反复计算的颜色。

以 PerformanceObserver 的 longtask 记录主线程。未检出表示没有达到 50ms 记录门槛的任务。切换顺序为歪头、回眸、恢复站立。总时间包含等待 AO 计算并重绘的时间，切换后可以先显示模型。每组数据为一次完整遍历，不能代表所有设备。首次从静物进入人像场景另计，最长任务从 288ms 变为 313ms，仍超过 250ms。原基线首次进入即为晴禾，没有单测从其他人切到晴禾。修改后先进入场景，最后切回晴禾。

| 角色 | 姿势 | 最长任务，毫秒 | 到等待结束，毫秒 |
|---|---|---|---|
| spring | tilt | 未检出 → 未检出 | 81 → 364 |
| spring | lookBack | 未检出 → 未检出 | 82 → 365 |
| spring | relaxed | 未检出 → 未检出 | 81 → 82 |
| academy | tilt | 未检出 → 未检出 | 87 → 1546 |
| academy | lookBack | 未检出 → 未检出 | 82 → 1498 |
| academy | relaxed | 未检出 → 未检出 | 83 → 82 |
| denia | tilt | 269 → 81 | 322 → 375 |
| denia | lookBack | 234 → 78 | 281 → 365 |
| denia | relaxed | 292 → 74 | 365 → 365 |

[基线数据](/private/tmp/portrait-qa/before/data.json) · [最终数据](/private/tmp/portrait-qa/after/data.json) · [首次进入](/private/tmp/portrait-qa/after/scene.json)

## C　肤色与曝光

- `src/scenes/portraitMaterials.ts` 使用 MeshPhysicalMaterial 的暖色宽峰 sheen 模拟皮肤掠射散射，降低皮肤基色与镜面强度。部分模型是没有可靠厚度的开放表面，透射会折射背景并增加渲染开销。这里使用不透明近似，未模拟真正的体积散射。
- `src/scenes/portraitActors.ts`、`portraitOcclusion.ts`、`studioPortraits.ts` 和 `human.ts` 应用标准材质参数。按双眼间距和方向计算脸部局部色差，保留 PMX 与内置人物原有肤色。光追克隆可保留材质参数和原始颜色。
- `src/scenes/portrait.ts` 仅调整人像太阳强度 2.7 → 1.98、半球光 0.9 → 1.02。全局曝光、白平衡、眼睛清漆、头发各向异性、阴影分辨率和构图算法未改。

Pillow 读取取景框 PNG。以投影双眼中点为原点，水平眼距为一个单位，向下为正。采样椭圆中心为 (0, 0.395)，半轴为 (0.78, 0.49)。峰值取整个椭圆全部 RGB 通道的最大值，未排除眼睛高光。额外取半径 0.065 的圆形区域，中心分别为 (0, 0.18)、(0.49, 0.32)、(0, 0.78)，作为鼻梁、颧骨、下颌的近似采样点。取均值后截为整数。发丝和绷带可能进入这些区域。

| 角色 | 峰值变化 | 鼻梁 RGB | 颧骨 RGB | 下颌 RGB |
|---|---|---|---|---|
| elysia | 231 → 222 | 217,203,197 | 206,179,172 | 184,168,152 |
| phrolova | 231 → 223 | 193,166,159 | 213,183,176 | 210,185,175 |
| miku | 251 → 249 | 214,199,190 | 200,170,165 | 189,161,135 |

## 验证

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm test` | 24 个测试文件通过，155 项通过，3 项按已有条件跳过 |
| `npm run test:e2e` | 桌面端 44 项、移动端 44 项全部通过，耗时 7.3 分钟 |
| `npm run build` | 成功，Vite 提示部分分块超过 500 kB |

脚本 `scripts/prepare-portraits.mjs` 对相同的初音缓存跳过写入。构建前后对比 `models/` 下 208 个文件的 SHA-256 和纳秒级修改时间，全部一致。没有提交模型、截图或其他二进制文件。测试在已有本地人像功能和素材齐备的工作区执行。

全量浏览器测试之后更新了千咲袜口的面区间。重新拍摄的千咲和晴禾 85mm 画面与上表修改后图片逐像素一致。[复测数据](/private/tmp/portrait-qa/verify/data.json)中，千咲切换最长任务 106ms，晴禾切换与变姿均未检出长任务。首次进入场景另测得 340ms，包含场景初始化。

[单元测试日志](/private/tmp/portrait-qa/tests-final.log) · [全量浏览器日志](/private/tmp/portrait-qa/e2e.log) · [生产构建日志](/private/tmp/portrait-qa/build-final.log)

最终分区表应用后，桌面和移动端的 4 项场景切换测试再次全部通过。[复测日志](/private/tmp/portrait-qa/repeat.log)
