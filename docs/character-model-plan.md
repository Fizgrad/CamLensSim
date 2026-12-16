# 人物角色改造方案：换源 · 材质 · 精度 · 动作

> 状态：**仅方案，未改动任何代码**。所有参数为建议起点值，需在实机上微调。
> 体检基准：`test-results/portrait-{original,miku,furina,jahoda}.png` + 源码实测。

---

## 0. 结论先行

1. **现在"假"的主因不是面数不够**，而是三件事：材质身份丢失（所有东西都是 roughness 0.83 的哑光黏土）、没有任何 AO/接触阴影（发际线不压额头、下颌不压脖子）、姿态是烘进顶点的（关节无法变形）。
2. **"换成开源模型"这条路，现有三个模型其实都不是开源的**：芙宁娜、雅珂达是游戏提取资产，初音是 MMD 二创模型。仓库已公开推送到 GitHub，这既是版权风险，也解释了为什么它们的材质怎么调都别扭——它们是给 unlit/toon 管线做的。
3. **最高 ROI 的顺序是：先定材质规范 + 补 AO/法线贴图，再换模型，最后做骨骼动作。** 反过来做，换完模型照样假。

---

## 1. 现状体检

### 1.1 四个角色的资产构成（实测）

| 角色 | 来源 | 规模 | 材质 | 骨架 | 授权 |
|---|---|---|---|---|---|
| 学院风 `original` | MakeHuman hm08 头 + 程序化身体 | 头 16,833 v / 33,568 t；身体 ≈5 万面但为 20+ 段独立管体 | `MeshPhysicalMaterial` × 8 | 无 | 头 CC0 / 身体自制 |
| 初音未来 `miku` | `Miku.rar` 转自定义 `.bin` | 48,420 v / 76,163 t / **44 个材质**（44 draw call） | 统一 `MeshStandardMaterial` roughness 0.83 | 无，姿态烘进顶点 | 非开源（MMD 二创） |
| 芙宁娜 `furina` | 游戏提取 GLB 8.9 MB | 5 mesh / 252 node / 1 skin / 0 动画 / 0 形态键 | **全部 `KHR_materials_unlit`** | 有，但被烘成静态网格 | 非开源 |
| 雅珂达 `jahoda` | 游戏提取 FBX 3.1 MB | 3 张贴图（颜/髮/体） | 4 个 `MeshStandardMaterial` | 有，按材质组旋转顶点 | 非开源 |

关键：`portraitActors.ts:19` 的 `cloth()` 对所有材质统一 `roughness: 0.83, metalness: 0, alphaTest: 0.12`。

### 1.2 材质：六个具体病灶

1. **材质身份丢失。** 皮肤、头发、金属扣、皮革、棉布全走同一个 `cloth()`，roughness 都是 0.83。视觉上读作"同一种哑光黏土"，这是廉价感的第一来源。
2. **unlit 模型被二次打光。** 芙宁娜 GLB 的 5 个材质全部带 `KHR_materials_unlit`——烘焙好的阴影和高光已经画在贴图里。转成 `MeshStandardMaterial` 后又被太阳照一遍，高光叠加、脸发灰。这是它看起来"贴纸感"的根因，不是贴图分辨率问题。
3. **完全没有 AO / 接触阴影。** `src/` 下没有任何 `SSAO`/`GTAO`/`aoMap`。发际线不压暗额头、下颌不压暗脖子、眼窝没有凹陷、鼻翼没有投影。人眼判断"假"的第一信号就是这个。
4. **没有法线 / 粗糙度贴图。** 四个角色都只有 diffuse。50mm f/1.8 下脸占画幅约 40%，这个距离需要毛孔级法线，否则皮肤必然像蜡。
5. **皮肤是"蜡"。** `human.ts:112`：`color #e5b49f, roughness 0.66, specularIntensity 0.48, clearcoat 0, sheen 0.21`——全局均匀。没有 T 区油光、没有次表面红移、耳朵不透光、唇部没有湿润高光。
6. **头发是"毡"。** `portraitHair.ts:79-84`：`anisotropy 0.68` 但 `roughness 0.84 / specularIntensity 0.18`，底色 `#15141a`。黑发几乎不反光，且所有 ribbon 合并进一个 mesh 一个材质，没有发丝级变化。

放大面部特写能看到：睫毛有几根飘在脸颊上（`human.ts:350-361` 的 15 根上睫毛按曲线采样，个别点落到面部外），眉毛"贴图烘的"和"管状做的"重叠成双层眉，眼白 `#cbbeb8` 偏灰导致眼睛读作两个黑洞。

### 1.3 建模精度：不是面数不够，是拓扑不对

- **头是连续的，身体是拼的。** 头 33.5k 面是 MakeHuman 连续网格；身体由 `organicGeometry` 生成的管体拼接（默认 56×24 ≈ 2.7k 面/段），关节处是"两根各自封口的管子互相插入"，**不共享边**。→ 无法蒙皮、无法变形，接缝只能靠重叠遮挡。
- **前臂没有解剖网格。** `human.ts:283-287` 的循环里只有 `articulatedHand()`，手臂本体是 `portraitGarments.ts` 的 `tailoredSleeve()` 棉布单层面片。所以肘部不可能弯，袖口和手是硬拼接。
- **脖子是独立管体插入头部。** `human.ts:296-298` 一根 4 点管体，与 `anatomicalHead.ts` 里 `join` 那段的法线不连续，特写下能看到从耳后到下巴的折痕。
- **头发太宽。** `portraitHair.ts:142` 单根 ribbon 宽 19–26 mm，共约 74 根 + 222 张卡片。真实发束在 6–10 mm 量级，现在读作"假发套"。
- **手是球窝关节。** 4 指 + 拇指各一段 `organicGeometry`，关节靠半径起伏模拟，不是真关节。

### 1.4 动作：姿态是"烘"进去的

`portraitActors.ts:31-63` 的 `poseMesh()` 按 `|x|` 的 smoothstep 权重绕 Z 轴旋转顶点：

- **腋下剪切**：权重在 `shoulder.x - 0.018 → +0.07` 之间线性过渡，肩部体积被拉扁（初音截图的左肩最明显）。
- **肘、腕、手指全死**：没有骨骼，手指永远半握，无法做"扶髋/抚发"这类可信手势。
- **头发、裙摆、衣褶全部冻结**。
- **四个 stance 只是 4 个标量**（`body/turn/tilt/arm`），无法表达重心转移、脊柱侧弯、肩胛联动。
- **芙宁娜走 `StaticGeometryGenerator` 烘成静态网格**，连骨骼都丢了，等于把一个可动画资产降级成雕像。

---

## 2. 方案 A：换模型

### 2.1 授权先过一遍（硬门槛）

| 来源 | 授权 | 可用性 |
|---|---|---|
| MakeHuman hm08 + morphs | **CC0** | ✅ 与现有头同源，仓库 README 已记录 |
| Blender Studio Human Base Meshes | **CC0** | ✅ 拓扑干净，但无贴图 |
| three.js `LeePerrySmith` 头 | **CC-BY 3.0** | ✅ 需署名；仅头/胸像，适合特写 |
| VRoid / VRM 样例 | 各模型自带 VRM 授权 | ⚠️ 逐个读 `VRM.meta`，多数禁止再分发 |
| 现有 miku / furina / jahoda | **非开源** | ❌ 公开仓库有风险，建议下线 |
| SMPL / SMPL-X | 研究授权 | ❌ 明确禁止商用/再分发 |

### 2.2 两条路线

**路线 1（推荐，写实向）：MakeHuman 全身 + Blender 预处理**

- 与现有头**同源**（hm08 + `asian-female-young`），比例和拓扑天然一致，不会出现"照片头 + 娃娃身"。
- 自带标准骨架、手指骨、表情形态键（`mouth-open`/`eye-close`/`brow-*`），可直接驱动眨眼。
- 导出 GLB → Draco + KTX2，8.9 MB 量级压到约 3 MB。
- 贴图：albedo 2k + 由高模烘的 normal / AO / curvature。**皮肤贴图包要逐个核对授权**，MakeHuman 基础资产是 CC0，但第三方 skin pack 不一定。

**路线 2（风格化）：VRM 1.0**

- 有 MToon、表情、spring bone，生态最完整。
- 但必须写 MToon → `MeshStandardMaterial` 转换器（见 §5 硬约束 1），否则光追模式下角色直接消失。

**不推荐继续用游戏提取模型**：unlit + 无形态键 + 授权风险，改造成本高于换源。

### 2.3 预处理管线

```
models/<id>/source/        原始资产（不进包）
models/<id>/LICENSE        授权原文
models/<id>/CREDITS.md     署名与来源链接
models/prepared/<id>.glb   draco + ktx2 + 去重 + 焊接
```

- 新增 `scripts/prepare-character.mjs`（`gltf-transform`）：`dedupe → prune → weld → quantize → draco → ktx2`。
- `portraitOptions.ts` 的 `characters` 增加元数据：`{ url, license, credit, height, eyeBone }`，**把授权信息变成数据而不是注释**，UI 上能直接显示署名。

---

## 3. 方案 B：材质重建（ROI 最高，先做这个）

### 3.1 角色材质规范 `src/scenes/character/materials.ts`

| 角色 | roughness | 其他关键参数 |
|---|---|---|
| 面部皮肤 | 0.42–0.58（贴图驱动） | `specularIntensity 0.35`；`clearcoat 0.06` 仅 T 区；`sheen 0.2` 暖色 |
| 耳 / 鼻 / 指 | 0.50 | `thickness 0.006` + `transmission 0.15`（仅高画质） |
| 头发 | 0.28–0.40 | `anisotropy 0.85`，方向沿发丝；`specularIntensity 0.55` |
| 棉布 | 0.85 | `sheen 0.25` |
| 针织 | 0.90 | `sheen 0.55`，暖 `sheenColor` |
| 丝绸 | 0.35 | `sheen 0.70` + `anisotropy 0.4` |
| 皮革 | 0.34 | `clearcoat 0.45`，`clearcoatRoughness 0.30` |
| 金属 | 0.28 | `metalness 0.90` |
| 眼白 | 0.18 | `clearcoat 0.4`，底色改 `#e8e2da`（现在 `#cbbeb8` 太灰） |
| 角膜 | 0.02 | `transmission 1`，`ior 1.376`，`thickness 0.002` |

做法：一个 `preset(role)` 工厂，导入的模型按材质名/UV 区域映射到 role，而不是全部走 `cloth()`。

### 3.2 贴图套件

- **ORM 打包**：R=AO / G=roughness / B=metalness，一张图喂三个槽位（three 原生按通道读取，可直接共用同一个 `Texture`）。
- **normal**：高模烘 + 毛孔平铺细节。两套 UV 叠加需要 `onBeforeCompile`，否则用单套 UV + 更高分辨率。
- **头发**：alpha 卡片 + 沿发丝的 anisotropy 方向图（或直接用 `uv.y` 作为方向，省一张图）。

### 3.3 皮肤次表面（两条路，按预算选）

- **便宜**：`onBeforeCompile` 注入 wrapped-lambert + 边缘红移（背光面乘暖色），约 30 行，只影响实时渲染。
- **真实**：`MeshPhysicalMaterial` 的 `transmission` 只给耳/鼻/唇这些小面积部位；需要额外 RT，建议只在"高"画质开。
- **硬约束**：光追会 clone 材质并丢掉 `onBeforeCompile`（`pathTracingScene.ts:132`），所以外观必须在不依赖 shader 注入时也成立 → 把"皮肤感"烘进 albedo 的色偏和 AO 里，shader 只当增强。

### 3.4 眼睛重做

现状：眼球 + limbal 环 + iris 冠 + pupil 冠 + 两颗**几何高光球**（`human.ts:337-342`）。

问题：高光是几何体，不随光源/视角变化，所以像"贴了个白点"；虹膜无折射视差，转头时瞳孔不"陷进去"；眼白偏灰。

方案：

1. 单眼球 + **角膜壳**（`transmission 1 / ior 1.376 / thickness 0.002`）。
2. 虹膜做**视差偏移**：UV 按 `viewDir.xy × depth` 偏移，转动时才有球体感。
3. **删掉几何高光球**，让太阳和天空的真实高光出现。
4. 下眼睑补一条细长湿润高光（`tear line`），这是"活人眼"的关键细节。

### 3.5 接触阴影

- **实时**：GTAO 半分辨率。注意现在渲染器是自定义 DOF（`depthOfField.ts`），不是 `EffectComposer`，需要单独接 pass 或在 DOF 前插入。
- **光追**：已有真实 GI，AO **必须关掉**，否则双重压暗。
- **廉价替代**：角色专用 AO 贴图 + 发际线/下颌的顶点 AO 烘焙。

### 3.6 三点光 + 灯光分层

现在只有 `sun 2.7 + hemi 0.9`（`portrait.ts:113-125`），单灯打脸必然平。

- `fill`：相机左侧 0.30，无阴影；
- `rim`：背后 30°、1.1，勾发丝边缘；
- 用 `light.layers` 只照角色，避免把背景一起提亮。

---

## 4. 方案 C：建模精度

- **精度预算**：头 35k / 身体 60k / 头发卡片 20k / 服装 25k ≈ **140k**。当前场景草地 5,500 instance，余量足够。
- **单一蒙皮网格**：删掉 `organicGeometry` 的肢体管体，改用 MakeHuman 连续网格；颈—头共享拓扑，消除折痕。
- **手**：真手指 + 指甲 + 掌纹法线。现在是管状手，特写下关节是球窝。
- **头发**：ribbon 宽度降到 **6–10 mm**，数量 ×2.5，三层深度（底衬 / 主体 / 飞发），加一圈发际线 AO。
- **服装**：袖子内侧补一层手臂（否则弯肘时袖子塌陷），裙摆改 12 段环向褶皱而不是单一 lathe。

---

## 5. 方案 D：动作

1. **统一 humanoid 骨骼映射** `character/humanoid.ts`：Hips / Spine / Chest / Neck / Head + Shoulder / UpperArm / LowerArm / Hand + 15 指骨。四个模型共用一套 pose 数据（VRM humanoid 规范可直接借用，非 VRM 模型也能映射）。
2. **姿态数据化**：stance 从 4 个标量改成 `{ bone: quaternion }` 表；重心转移用 **hips 位移 + 胸廓反向旋转**，而不是整体旋转 actor（现在 `actor.rotation.y = stance.body` 连影子一起转）。
3. **idle 微动作**（"活人感"的最大来源，成本极低）：
   - 呼吸 8 s 循环：胸 0.5° pitch + 2 mm 起伏；
   - 眨眼 4–7 s 随机，20% 概率双眨；
   - 眼球微扫视 0.8–1.5°，1.5–3 s 一次；
   - 头部 1.2° 慢摆，与呼吸错相。
4. **弹簧骨**：6–8 条 verlet 链（发束/裙摆），3 次迭代，0.3 m/s 微风——和樱花用同一个风场。
5. **脚部 2-bone IK**：保证换姿势时双脚不悬空、不穿地。
6. **保留 SkinnedMesh 到运行时**，删掉 `StaticGeometryGenerator` 烘焙路径（芙宁娜）。

---

## 6. 与现有管线的三条硬约束

1. **`pathTracingScene.ts:113`** 会跳过任何非 `MeshStandardMaterial`/`MeshBasicMaterial` 的对象 → toon 或自定义 shader 材质在光追模式下**整个角色消失**。
2. **`pathTracingScene.ts:132`** 光追会 `source.clone()` → `onBeforeCompile`、自定义 uniform 全部丢失。
3. **`portraitActors.ts` 的眼点、身高、缩放手写死**（`eye: V(-0.039, 1.566, 0.073)` 等）→ 换模型必然错位。改成从骨骼 `Head`/`LeftEye` 世界坐标推导，按身高归一化、脚底贴地，再调相机距离而不是缩放角色。同时 `portrait.ts:23-28` 的 `landmarks` 与 `defaultFocusPoint` 全部要重算，否则"眼部对焦"会偏。

---

## 7. 实施顺序与验收

| 里程碑 | 内容 | 验收 |
|---|---|---|
| **M1** | 换源 + 归一化（先跑通 1 个 CC0 角色，其余下线） | 光追/实时都出现角色；眼部对焦命中；无 404 |
| **M2** | 材质规范 + ORM/normal/AO 贴图 + 三点光 | 面部特写截图对比；材质可区分（皮肤/发/布/金属） |
| **M3** | 骨骼 + idle + 脚部 IK | 眨眼/呼吸可录屏；换 stance 无穿模 |
| **M4** | 眼睛重做 + 头发卡片 + 接触阴影 | 眼部特写无几何高光；发际线有 AO |

每个里程碑跑 `npm run typecheck && npm test && npm run build`，并保留一张同机位截图做 A/B。

---

## 8. 风险

- 写实皮肤在缺 SSS 时容易"塑料"，需要靠 AO + 法线 + 色偏补，单靠调 roughness 补不回来。
- 光追与实时是两套外观，容易漂移 → 建议固定一个"基准外观"，光追只允许更准，不允许更亮。
- 换模型会连带 `landmarks`、`defaultFocusPoint`、`portraitScene.defaultPose` 全部失效，需要一起改。
- 授权：上线前把 `models/*/LICENSE` 与 UI 署名补齐，尤其是 CC-BY 的头部扫描资产。
