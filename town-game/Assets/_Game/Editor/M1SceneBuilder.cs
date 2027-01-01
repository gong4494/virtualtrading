using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace TownGame.EditorTools
{
    /// <summary>菜单"小镇 / 生成 M1 场景"：自动搭好测试场地、角色、汽车、镜头和触屏界面。</summary>
    public static class M1SceneBuilder
    {
        const string Root = "Assets/_Game";
        const string ScenePath = Root + "/Scenes/M1.unity";
        const string TuningPath = Root + "/Data/CarTuning.asset";

        [MenuItem("小镇/生成 M1 场景")]
        public static void Build()
        {
            if (EditorApplication.isPlaying)
            {
                EditorUtility.DisplayDialog("生成 M1 场景", "请先停止运行，再生成场景。", "好");
                return;
            }
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            if (File.Exists(ScenePath) && !EditorUtility.DisplayDialog("生成 M1 场景",
                    "M1 场景已存在，重新生成会覆盖你在场景里的改动（车辆参数会保留）。", "覆盖", "取消")) return;

            foreach (string folder in new[] { "Scenes", "Data", "Materials" })
                if (!AssetDatabase.IsValidFolder(Root + "/" + folder)) AssetDatabase.CreateFolder(Root, folder);

            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.DefaultGameObjects, NewSceneMode.Single);
            BuildWorld();

            var orbit = Camera.main.gameObject.AddComponent<OrbitCamera>();
            PlayerInteractor player = BuildPlayer(orbit);
            orbit.target = player.transform;
            BuildCar(new Vector3(4f, 0.6f, 4f));
            BuildUi(player);

            EditorSceneManager.SaveScene(scene, ScenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
            AssetDatabase.SaveAssets();
            Debug.Log("M1 场景已生成：" + ScenePath + "，点运行即可试玩。");
        }

        // ---------- 场地 ----------

        static void BuildWorld()
        {
            Transform world = new GameObject("World").transform;
            Material grass = Mat("Grass", new Color(0.48f, 0.68f, 0.40f));
            Material road = Mat("Road", new Color(0.28f, 0.30f, 0.34f));
            Material wall = Mat("Wall", new Color(0.78f, 0.80f, 0.82f));
            Material ramp = Mat("Ramp", new Color(0.95f, 0.72f, 0.28f));
            Material cone = Mat("Cone", new Color(0.95f, 0.42f, 0.20f));
            Material[] houses =
            {
                Mat("HouseA", new Color(0.93f, 0.60f, 0.52f)),
                Mat("HouseB", new Color(0.55f, 0.74f, 0.86f)),
                Mat("HouseC", new Color(0.96f, 0.86f, 0.62f)),
            };

            Box(world, "Ground", new Vector3(0f, -0.5f, 0f), new Vector3(200f, 1f, 200f), grass);

            Box(world, "WallN", new Vector3(0f, 4f, 100f), new Vector3(200f, 8f, 1f), wall);
            Box(world, "WallS", new Vector3(0f, 4f, -100f), new Vector3(200f, 8f, 1f), wall);
            Box(world, "WallE", new Vector3(100f, 4f, 0f), new Vector3(1f, 8f, 200f), wall);
            Box(world, "WallW", new Vector3(-100f, 4f, 0f), new Vector3(1f, 8f, 200f), wall);

            // 环形路，路面只是外观，没有碰撞
            Road(world, new Vector3(0f, 0f, 60f), new Vector3(130f, 0.04f, 10f), road);
            Road(world, new Vector3(0f, 0f, -60f), new Vector3(130f, 0.04f, 10f), road);
            Road(world, new Vector3(60f, 0f, 0f), new Vector3(10f, 0.04f, 110f), road);
            Road(world, new Vector3(-60f, 0f, 0f), new Vector3(10f, 0.04f, 110f), road);

            // 环路内侧的房子，用来测试镜头避障和绕行
            for (int i = 0; i < 6; i++)
            {
                float h = 5f + i % 3 * 2.5f;
                Box(world, "House", new Vector3(-40f + i * 16f, h / 2f, 42f), new Vector3(9f, h, 9f), houses[i % 3]);
            }

            // 坡道：测试悬挂和腾空
            GameObject slope = Box(world, "Ramp", new Vector3(-30f, 0.6f, -20f), new Vector3(7f, 0.5f, 12f), ramp);
            slope.transform.rotation = Quaternion.Euler(-12f, 0f, 0f);

            // 绕桩：测试转向，桩可以撞飞
            for (int i = 0; i < 7; i++)
            {
                GameObject c = Box(world, "Cone", new Vector3(30f, 0.5f, -35f + i * 11f), new Vector3(0.5f, 1f, 0.5f), cone);
                c.AddComponent<Rigidbody>().mass = 8f;
            }

            // 台阶：测试步行和跳跃
            for (int i = 0; i < 5; i++)
                Box(world, "Step", new Vector3(-10f, 0.15f + i * 0.15f, -6f - i * 0.8f), new Vector3(4f, 0.3f + i * 0.3f, 0.8f), wall);
        }

        static GameObject Box(Transform parent, string name, Vector3 position, Vector3 size, Material material)
        {
            GameObject go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = name;
            go.transform.SetParent(parent, false);
            go.transform.localPosition = position;
            go.transform.localScale = size;
            go.GetComponent<Renderer>().sharedMaterial = material;
            return go;
        }

        static void Road(Transform parent, Vector3 position, Vector3 size, Material material) =>
            NoCollider(Box(parent, "Road", position, size, material));

        static GameObject NoCollider(GameObject go)
        {
            Object.DestroyImmediate(go.GetComponent<Collider>());
            return go;
        }

        static Material Mat(string name, Color color)
        {
            string path = Root + "/Materials/" + name + ".mat";
            var material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material != null) return material;
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");
            material = new Material(shader) { color = color };
            AssetDatabase.CreateAsset(material, path);
            return material;
        }

        // ---------- 角色 ----------

        static PlayerInteractor BuildPlayer(OrbitCamera orbit)
        {
            var go = new GameObject("Player") { tag = "Player" };
            go.transform.position = new Vector3(0f, 0.1f, 0f);

            var controller = go.AddComponent<CharacterController>();
            controller.height = 1.8f;
            controller.radius = 0.35f;
            controller.center = new Vector3(0f, 0.9f, 0f);

            var model = new GameObject("Model");
            model.transform.SetParent(go.transform, false);
            GameObject torso = NoCollider(GameObject.CreatePrimitive(PrimitiveType.Capsule));
            torso.name = "Body";
            torso.transform.SetParent(model.transform, false);
            torso.transform.localPosition = new Vector3(0f, 0.9f, 0f);
            torso.transform.localScale = new Vector3(0.6f, 0.9f, 0.6f);
            torso.GetComponent<Renderer>().sharedMaterial = Mat("Player", new Color(0.25f, 0.45f, 0.85f));
            // 帽檐，用来看清角色朝向
            NoCollider(Box(model.transform, "Visor", new Vector3(0f, 1.5f, 0.28f), new Vector3(0.36f, 0.1f, 0.25f),
                Mat("Visor", new Color(0.95f, 0.95f, 0.95f))));

            go.AddComponent<PlayerMotor>().orbitCamera = orbit;
            var driver = go.AddComponent<PlayerDriver>();
            driver.orbitCamera = orbit;
            driver.model = model;
            return go.AddComponent<PlayerInteractor>();
        }

        // ---------- 汽车 ----------

        static void BuildCar(Vector3 position)
        {
            var tuning = AssetDatabase.LoadAssetAtPath<CarTuning>(TuningPath);
            if (tuning == null)
            {
                tuning = ScriptableObject.CreateInstance<CarTuning>();
                AssetDatabase.CreateAsset(tuning, TuningPath);
            }

            var root = new GameObject("Car");
            root.transform.position = position;
            root.AddComponent<Rigidbody>().mass = tuning.settings.mass;

            Material paint = Mat("CarPaint", new Color(0.88f, 0.26f, 0.24f));
            Material glass = Mat("Glass", new Color(0.18f, 0.24f, 0.30f));
            Material tire = Mat("Tire", new Color(0.10f, 0.10f, 0.11f));
            Box(root.transform, "Body", new Vector3(0f, 0.55f, 0f), new Vector3(1.8f, 0.55f, 4.1f), paint);
            Box(root.transform, "Cabin", new Vector3(0f, 1.05f, -0.25f), new Vector3(1.5f, 0.5f, 2f), glass);
            NoCollider(Box(root.transform, "Lights", new Vector3(0f, 0.6f, 2.05f), new Vector3(1.5f, 0.14f, 0.06f),
                Mat("Lights", new Color(1f, 0.96f, 0.75f))));

            var car = root.AddComponent<CarController>();
            car.tuning = tuning;
            float radius = tuning.settings.wheelRadius;
            string[] names = { "FL", "FR", "RL", "RR" };
            for (int i = 0; i < 4; i++)
            {
                float x = i % 2 == 0 ? -0.85f : 0.85f;
                float z = i < 2 ? 1.3f : -1.3f;

                Transform mount = new GameObject("Mount" + names[i]).transform;
                mount.SetParent(root.transform, false);
                mount.localPosition = new Vector3(x, 0.5f, z);
                car.mounts[i] = mount;

                Transform pivot = new GameObject("Wheel" + names[i]).transform;
                pivot.SetParent(root.transform, false);
                pivot.localPosition = new Vector3(x, 0.25f, z);
                GameObject mesh = NoCollider(GameObject.CreatePrimitive(PrimitiveType.Cylinder));
                mesh.transform.SetParent(pivot, false);
                mesh.transform.localRotation = Quaternion.Euler(0f, 0f, 90f);
                mesh.transform.localScale = new Vector3(radius * 2f, 0.13f, radius * 2f);
                mesh.GetComponent<Renderer>().sharedMaterial = tire;
                car.wheelVisuals[i] = pivot;
            }
        }

        // ---------- 界面 ----------

        static void BuildUi(PlayerInteractor player)
        {
            var canvasGo = new GameObject("UI", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasGo.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = canvasGo.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920f, 1080f);
            scaler.matchWidthOrHeight = 1f;

            // 先建的在下层：转视角区域垫底，按钮盖在上面
            RectTransform look = Stretch(canvasGo.transform, "LookArea");
            look.gameObject.AddComponent<Image>().color = Color.clear;

            RectTransform safe = Stretch(canvasGo.transform, "SafeArea");
            RectTransform walk = Stretch(safe, "WalkControls");
            RectTransform car = Stretch(safe, "CarControls");

            var bottomLeft = Vector2.zero;
            var bottomRight = new Vector2(1f, 0f);

            RectTransform stick = Circle(safe, "Joystick", bottomLeft, new Vector2(260f, 260f), 320f, 0.25f);
            RectTransform handle = Circle(stick, "Handle", new Vector2(0.5f, 0.5f), Vector2.zero, 140f, 0.6f);
            handle.GetComponent<Image>().raycastTarget = false;
            var joystick = stick.gameObject.AddComponent<VirtualJoystick>();
            joystick.handle = handle;

            var input = new GameObject("GameInput").AddComponent<GameInput>();
            input.joystick = joystick;
            input.lookArea = look.gameObject.AddComponent<LookArea>();
            input.jumpButton = Button(walk, "跳", bottomRight, new Vector2(-200f, 200f), 190f);
            input.gasButton = Button(car, "油门", bottomRight, new Vector2(-180f, 240f), 210f);
            input.brakeButton = Button(car, "刹车", bottomRight, new Vector2(-420f, 180f), 190f);
            input.handbrakeButton = Button(car, "手刹", bottomRight, new Vector2(-400f, 400f), 150f);
            input.resetButton = Button(car, "复位", new Vector2(1f, 1f), new Vector2(-130f, -130f), 130f);
            input.interactButton = Button(safe, "上车", bottomRight, new Vector2(-180f, 480f), 170f);

            Text speed = Label(car, "0 km/h", 60);
            speed.name = "Speed";
            speed.rectTransform.anchorMin = speed.rectTransform.anchorMax = new Vector2(0.5f, 0f);
            speed.rectTransform.anchoredPosition = new Vector2(0f, 90f);
            speed.rectTransform.sizeDelta = new Vector2(400f, 90f);

            var hud = canvasGo.AddComponent<Hud>();
            hud.player = player;
            hud.safeArea = safe;
            hud.walkControls = walk.gameObject;
            hud.carControls = car.gameObject;
            hud.interactButton = input.interactButton.gameObject;
            hud.interactLabel = input.interactButton.GetComponentInChildren<Text>();
            hud.speedLabel = speed;
            car.gameObject.SetActive(false);
        }

        static RectTransform Rect(Transform parent, string name)
        {
            var rect = new GameObject(name, typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            return rect;
        }

        static RectTransform Stretch(Transform parent, string name)
        {
            RectTransform rect = Rect(parent, name);
            rect.anchorMin = Vector2.zero;
            rect.anchorMax = Vector2.one;
            rect.offsetMin = rect.offsetMax = Vector2.zero;
            return rect;
        }

        static RectTransform Circle(Transform parent, string name, Vector2 anchor, Vector2 position, float size, float alpha)
        {
            RectTransform rect = Rect(parent, name);
            rect.anchorMin = rect.anchorMax = anchor;
            rect.anchoredPosition = position;
            rect.sizeDelta = new Vector2(size, size);
            var image = rect.gameObject.AddComponent<Image>();
            image.sprite = AssetDatabase.GetBuiltinExtraResource<Sprite>("UI/Skin/Knob.psd");
            image.color = new Color(1f, 1f, 1f, alpha);
            return rect;
        }

        static HoldButton Button(Transform parent, string label, Vector2 anchor, Vector2 position, float size)
        {
            RectTransform rect = Circle(parent, label, anchor, position, size, 0.55f);
            Text text = Label(rect, label, 44);
            text.color = new Color(0.12f, 0.14f, 0.18f);
            text.rectTransform.anchorMin = Vector2.zero;
            text.rectTransform.anchorMax = Vector2.one;
            text.rectTransform.offsetMin = text.rectTransform.offsetMax = Vector2.zero;
            return rect.gameObject.AddComponent<HoldButton>();
        }

        static Text Label(Transform parent, string content, int size)
        {
            var text = Rect(parent, "Label").gameObject.AddComponent<Text>();
            text.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            text.text = content;
            text.fontSize = size;
            text.alignment = TextAnchor.MiddleCenter;
            text.color = Color.white;
            text.raycastTarget = false;
            return text;
        }
    }
}
