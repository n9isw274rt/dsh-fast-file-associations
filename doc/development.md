# 开发与自测

## 目录

```
index.js            宿主插件：包装两个方法、管理助手、缓存与回退
helper.ps1          常驻助手：Add-Type 一次 + C# 关联读取器（L/R/O/S/C 命令）
cordis.patch.yml    bundle 补丁，插入一行插件
package.json        bundle 清单（dsh.bundle.patch + 导出 locale/icon）
locale/{en,zh}.json 插件页标题、描述、详情文档路径
icon.svg            插件图标
doc/                文档
dev/                自测脚本（不随 bundle 加载）
```

## 参数

都在 `index.js` 顶部，改完需要重启宿主：

| 常量 | 默认 | 作用 |
|---|---|---|
| `CACHE_TTL_MS` | 10 分钟 | 同一扩展名答案的有效期，过期后用 `R` 重建 |
| `REQUEST_TIMEOUT_MS` | 5000 | 单次助手请求超时，超时视为助手卡死并重启 |
| `START_TIMEOUT_MS` | 20000 | 助手从启动到 `{"ready":true}` 的上限 |
| `MAX_CACHED_CLASSES` | 256 | 宿主内存里最多缓存多少个扩展名 |
| `RESTART_COOLDOWN_MS` | 30000 | 助手崩溃后的重启冷却，避免每点一次就 fork 一次 |
| 预热延时 | 1200 | `apply` 后多久在后台拉起助手 |

## 本地自测

需要 Node ≥ 20（DSH 自带的运行时即可）。全部脚本都从仓库内相对定位，不依赖绝对路径。

```powershell
# 语法检查
node --check index.js

# 直接测助手协议：冷启动、L/R/S、未知命令、字段合法性
node dev/test-helper.mjs

# 用桩控制器加载真实插件模块，走一遍包装后的方法
node dev/harness.mjs          # 缓存命中、跨类型、无扩展名、性能数字

# 显式「用某应用打开」的快路径（会用记事本开一个临时 txt，测完自动关闭/删除）
node dev/harness-open.mjs

# 助手不可用时的回退（临时把 helper.ps1 改名，测完改回）
node dev/harness-fallback.mjs
```

`dev/harness.mjs` 会打印类似：

```
first .xlsx (helper cold)           167 ms   apps=23  default=WPS Office
same class, other file              0.03 ms   apps=23  default=WPS Office
```

## 装到本地 DSH 里试

改完代码后：插件管理里移除旧的，再「添加插件 → 本地目录」选本仓库目录；然后重启 DSH。

> 改 `index.js` 必须重启宿主才会加载新代码（模块只导入一次）。改 `helper.ps1` 则需要重启宿主或让助手重启一次。

## metrics.jsonl

每次查询/打开追加一行：

```json
{"at":"2026-11-28T01:47:09.380Z","event":"query","associationClass":".xlsx","applications":23,"bytes":56587,"ms":217.5}
{"at":"2026-11-28T01:47:35.905Z","event":"open","associationClass":".txt","application":"C:\\Windows\\system32\\notepad.exe","ms":205.4}
{"at":"...","event":"helper-failure","message":"helper exited with 1"}
```

- `ms` 是宿主方法内部的耗时（不含 RPC 传输）。
- 满 1000 行轮转为 `metrics.jsonl.1`。
- 删除该文件不影响功能。

## 发版检查表

- [ ] `node --check index.js`
- [ ] `node dev/test-helper.mjs` 通过（协议与字段形状）
- [ ] `node dev/harness.mjs` 命中缓存 < 1 ms，内置路径调用次数为 0
- [ ] `node dev/harness-fallback.mjs` 正确委派
- [ ] `package.json` 版本号 + `files` 覆盖所有运行期文件
- [ ] `locale/*.json` 的 `meta.detail` 指向 `doc/DETAIL.md`
- [ ] 在真实 DSH 里装一次，点一次菜单，确认 `metrics.jsonl` 出现 `ms` 为个位数
