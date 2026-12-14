# 卡提希娅单角色蒙皮验证

建议采用 A。两组使用相同的 51,751 个顶点、同一套骨骼和相同相机。A 在肩关节附近保留了更多体积。B 不需要 Blender，适合快速生成初稿，但肩下截面收缩更明显。生产管线采用 A 时需要离线维护各角色的代理网格和关节标定，浏览器只需要 Three.js。

| 观察项 | A · Blender 4.3.2 | B · 程序化 |
|---|---|---|
| 85 mm | [特写](/private/tmp/rig/A-85.png) | [特写](/private/tmp/rig/B-85.png) |
| 24 mm | [自然站立](/private/tmp/rig/A-24.png) | [自然站立](/private/tmp/rig/B-24.png) |
| 上臂绕 Z 轴转 40° | [检查图](/private/tmp/rig/A-stress.png) | [检查图](/private/tmp/rig/B-stress.png) |
| 回眸、微倾、舒展 | [回眸](/private/tmp/rig/A-lookBack.png) · [微倾](/private/tmp/rig/A-tilt.png) · [舒展](/private/tmp/rig/A-open.png) | [回眸](/private/tmp/rig/B-lookBack.png) · [微倾](/private/tmp/rig/B-tilt.png) · [舒展](/private/tmp/rig/B-open.png) |
| 自然站立手部横距，右 / 左 | 0.245 / 0.243 m | 0.245 / 0.243 m |
| 肩下厚度，40° 前后 | 58.01 → 58.03 mm | 58.01 → 55.41 mm |
| 绑定姿势最大顶点位移 | 4.64 × 10⁻⁸ m | 4.50 × 10⁻⁸ m |
| 四姿势同步 setActorPose 单次范围 | 59.1–79.8 ms | 55.0–64.8 ms |

## 方法和限制

- 文档所列层级共 19 个节点，含 Hips，保留了全部名称。两组都使用 4 槽归一化权重，虹膜完全跟随 Head。首个眼点保持在 (-0.00689, 1.57552, 0.08424) m。
- A 在第 9 号材质组的身体代理上焊接重复位置，调用 ARMATURE_AUTO。11,322 个源顶点全部取得权重，限制每个顶点最多 4 个影响。按原始索引直接回填颈下 8,749 个顶点，另导出 proxy.glb 供检查，避免 GLB 的顶点重排。B 用骨段距离和关节过渡带。两组对头发、饰品、披带等采用相同的分区规则。
- 手部取局部坐标中由 Hand 主导、原始 |x| 大于 0.48 m 且 z 大于 −0.13 m 的远端顶点，报告 |x| 最大值。肩部在距肩关节沿上臂 34–66 mm 的带内，测同一组顶点在上臂垂线上的投影跨度。这是局部截面估计，不能代替全腋下最窄处扫描。
- 预览使用现有网站的网格、材质分组、眼点测量和 AO，逐点检查位置后替换蒙皮。7.png 的身体皮肤区有零透明度，两组预览仅对该皮肤关闭透明裁切，避免手腿消失。未修改线上材质或模型。大幅屈肘时披带与腿部的间距还需要逐姿势复查。
- 本次为独立浏览器实验，未接入正式加载器。计时不含异步 AO、图形绘制和浏览器长任务统计。全量性能基线、全角色验收及四套工程测试留待确认后的接入阶段。截图和测量数据是本机临时文件。

## 本机复现

在项目根目录启动 npm run dev，确保预览地址使用 127.0.0.1 的 5173 端口。另开终端，将 blender 替换为可用的 Blender 可执行文件。

```sh
node scripts/rig-trial/cartethyia.mjs /private/tmp/rig
blender --background --factory-startup --python-exit-code 1 --python scripts/rig-trial/auto.py -- /private/tmp/rig
node scripts/rig-trial/cartethyia.mjs /private/tmp/rig --auto
node scripts/rig-trial/preview.mjs /private/tmp/rig
```

输出目录包含关节表 joints.json、A.json、B.json、两套试验二进制和同机位截图。重新调整关节后须从第一步重新执行。
