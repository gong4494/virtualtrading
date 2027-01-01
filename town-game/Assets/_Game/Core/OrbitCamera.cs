using UnityEngine;

namespace TownGame
{
    /// <summary>第三人称环绕镜头：步行和开车共用，遇到墙会拉近。</summary>
    [RequireComponent(typeof(Camera))]
    public class OrbitCamera : MonoBehaviour
    {
        public Transform target;

        [Header("步行")]
        public float walkDistance = 4.5f;
        public float walkHeight = 1.5f;

        [Header("开车")]
        public float carDistance = 7.5f;
        public float carHeight = 1.6f;
        public float carPitch = 14f;
        [Tooltip("松手多久后镜头自动回到车尾")]
        public float realignDelay = 1.2f;
        public float realignSpeed = 3f;

        [Header("通用")]
        public float minPitch = -20f;
        public float maxPitch = 70f;
        public float collisionRadius = 0.25f;
        public float baseFov = 60f;
        public float maxSpeedFov = 72f;

        readonly RaycastHit[] hits = new RaycastHit[16];
        Camera cam;
        CarController car;
        float yaw, pitch = 15f, height, desiredDistance, currentDistance, lastLookTime;

        /// <summary>镜头的水平朝向，角色按它决定"前方"。</summary>
        public Quaternion YawRotation => Quaternion.Euler(0f, yaw, 0f);

        void Awake()
        {
            cam = GetComponent<Camera>();
            desiredDistance = currentDistance = walkDistance;
            height = walkHeight;
            if (target != null) yaw = target.eulerAngles.y;
        }

        /// <summary>切换跟随对象。开车时传入 drivenCar，步行时传 null。</summary>
        public void Follow(Transform newTarget, CarController drivenCar)
        {
            target = newTarget;
            car = drivenCar;
            lastLookTime = float.NegativeInfinity;
        }

        void LateUpdate()
        {
            if (target == null) return;
            float dt = Time.deltaTime;

            Vector2 look = GameInput.Instance.Look;
            if (look.sqrMagnitude > 0.0001f) lastLookTime = Time.time;
            yaw += look.x;
            pitch = Mathf.Clamp(pitch - look.y, minPitch, maxPitch);

            float fov = baseFov;
            if (car != null)
            {
                float speed = car.ForwardSpeed;
                if (Time.time - lastLookTime > realignDelay && Mathf.Abs(speed) > 1.5f)
                {
                    // 倒车时看向车后方
                    float behind = target.eulerAngles.y + (speed < 0f ? 180f : 0f);
                    float t = Smooth(realignSpeed, dt);
                    yaw = Mathf.LerpAngle(yaw, behind, t);
                    pitch = Mathf.Lerp(pitch, carPitch, t);
                }
                fov = Mathf.Lerp(baseFov, maxSpeedFov, Mathf.Abs(speed) / car.MaxSpeed);
            }
            cam.fieldOfView = Mathf.Lerp(cam.fieldOfView, fov, Smooth(4f, dt));

            float blend = Smooth(6f, dt);
            desiredDistance = Mathf.Lerp(desiredDistance, car != null ? carDistance : walkDistance, blend);
            height = Mathf.Lerp(height, car != null ? carHeight : walkHeight, blend);

            Vector3 pivot = target.position + Vector3.up * height;
            Quaternion rotation = Quaternion.Euler(pitch, yaw, 0f);
            Vector3 back = rotation * Vector3.back;

            // 遇墙立刻拉近，离开墙后慢慢拉远
            float free = FreeDistance(pivot, back, desiredDistance);
            currentDistance = free < currentDistance ? free : Mathf.Lerp(currentDistance, free, blend);
            transform.SetPositionAndRotation(pivot + back * currentDistance, rotation);
        }

        float FreeDistance(Vector3 origin, Vector3 direction, float distance)
        {
            int count = Physics.SphereCastNonAlloc(origin, collisionRadius, direction, hits, distance,
                Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore);
            float nearest = distance;
            for (int i = 0; i < count; i++)
            {
                if (hits[i].transform.IsChildOf(target)) continue;
                nearest = Mathf.Min(nearest, hits[i].distance);
            }
            return Mathf.Max(nearest, 0.3f);
        }

        // 与帧率无关的平滑系数
        static float Smooth(float speed, float dt) => 1f - Mathf.Exp(-speed * dt);
    }
}
