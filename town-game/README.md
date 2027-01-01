# 小镇（M1：手感原型）

低多边形手机开放小镇。当前阶段只有走路、镜头、开车、上下车和触屏操作。

## 首次安装

需要 Unity 6（6000.0 LTS 或更新），并勾选 Android Build Support。

仓库里只有脚本，Unity 的工程配置由你本机的版本生成：

1. 在 Unity Hub 用 **Universal 3D** 模板新建一个临时项目，放在仓库外，打开一次后关闭。
2. 把临时项目的 `Packages` 和 `ProjectSettings` 两个文件夹复制到 `town-game/`。
3. 把临时项目 `Assets` **里面的内容**复制到 `town-game/Assets/`。不要替换整个 `Assets` 文件夹，否则会丢掉 `_Game`。
4. 在 Hub 选 Add > Add project from disk，打开 `town-game`。
5. 点顶部菜单 **小镇 > 生成 M1 场景**，再点运行。
6. 没问题后，把新增文件（包括所有 `.meta`）提交到 Git。

## 操作

| 动作 | 键盘 | 触屏 | 手柄 |
|---|---|---|---|
| 移动 / 转向 | WASD / A D | 左侧摇杆 | 左摇杆 |
| 跑 | 左 Shift | 摇杆推到底 | LB |
| 跳 / 手刹 | 空格 | 跳 / 手刹 | A |
| 油门 / 刹车倒车 | W / S | 油门 / 刹车 | RT / LT |
| 上下车 | E | 上车 / 下车 | Y |
| 翻车复位 | R | 复位 | X |
| 视角 | 鼠标拖动 | 拖动空白处 | 右摇杆 |

## 调手感

车辆：选中 `Assets/_Game/Data/CarTuning`，运行时直接改，停止后仍保留。

| 感觉 | 改什么 |
|---|---|
| 加速慢 / 太快 | `acceleration`、`maxSpeed` |
| 转弯迟钝 / 太灵敏 | `lowSpeedSteerAngle`、`highSpeedSteerAngle`、`steerSpeed` |
| 想更容易漂移 | 降低 `rearGrip` 或 `handbrakeGrip` |
| 车身太晃 | 降低 `bodyRoll`，提高 `damper` |

角色和镜头：改 Player、Main Camera 上的参数。这些在运行时修改不会保留，要停止后再填。

## 打包到安卓手机

1. 手机打开"开发者选项"和"USB 调试"，连接电脑。
2. File > Build Profiles，选 Android，点 Switch Platform。
3. 点 Build And Run。

## M1 完成标准

- 在空地上开车 5 分钟不无聊
- 上下车 20 次不出错，贴墙停车也能下车
- 手机上能同时用摇杆、按钮和转视角，帧率稳定在 30 以上
